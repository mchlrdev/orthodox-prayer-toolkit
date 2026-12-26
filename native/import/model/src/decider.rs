//! Decisions on a GGUF model: the model reads the prompt once; then, item by
//! item, "n=" is appended and the probability of each option letter is read as
//! the next token. The likeliest letter is appended before the next item, so
//! the model sees its earlier answers. No text is generated for a Decision.

use std::num::NonZeroU32;
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};

use llama_cpp_2::context::params::LlamaContextParams;
use llama_cpp_2::llama_backend::LlamaBackend;
use llama_cpp_2::model::LlamaModel;
use llama_cpp_2::model::params::LlamaModelParams;
use llama_cpp_2::sampling::LlamaSampler;
use llama_cpp_2::token::LlamaToken;
use llama_cpp_2::{json_schema_to_grammar, list_llama_ggml_backend_devices};

use crate::memory;
use crate::protocol::{Device, Generate, Prompt};
use crate::sequence::Sequence;

const CONTEXT_SIZE: u32 = 8192;
/// GPU layers when "all of them" is meant.
const ALL_LAYERS: u32 = 999;

fn gpus() -> Vec<String> {
    list_llama_ggml_backend_devices()
        .into_iter()
        .filter(|d| d.backend != "CPU" && d.backend != "BLAS")
        .map(|d| {
            if d.description.is_empty() {
                d.name
            } else {
                d.description
            }
        })
        .collect()
}

const BACKEND: Option<&str> = if cfg!(target_os = "macos") { Some("metal") } else { None };

/// What a load would pick, without loading the weights.
pub fn probe() -> Device {
    let listed = gpus();
    let gpu = BACKEND.is_some() && !listed.is_empty();
    Device {
        placement: if gpu { "gpu" } else { "cpu" },
        backend: BACKEND,
        gpus: if gpu { listed.clone() } else { Vec::new() },
        listed,
        fallback: false,
        loaded: false,
    }
}

pub struct Loaded {
    model: LlamaModel,
    pub device: Device,
}

impl Loaded {
    pub fn open(backend: &LlamaBackend, path: &Path) -> Result<Loaded, String> {
        memory::check(path)?;
        let attempt = |layers: u32| {
            let params = LlamaModelParams::default().with_n_gpu_layers(layers);
            LlamaModel::load_from_file(backend, path, &params).map_err(|e| format!("The model cannot be loaded: {e}"))
        };
        let listed = gpus();
        let mut fallback = false;
        let mut layers = if BACKEND.is_some() && !listed.is_empty() {
            ALL_LAYERS
        } else {
            0
        };
        let model = match attempt(layers) {
            Ok(model) => model,
            Err(_) if layers > 0 => {
                (layers, fallback) = (0, true);
                attempt(0)?
            }
            Err(error) => return Err(error),
        };
        let device = Device {
            placement: if layers > 0 { "gpu" } else { "cpu" },
            backend: BACKEND,
            gpus: if layers > 0 || fallback {
                listed.clone()
            } else {
                Vec::new()
            },
            listed,
            fallback,
            loaded: true,
        };
        Ok(Loaded { model, device })
    }

    pub fn session<'m>(&'m self, backend: &LlamaBackend) -> Result<Session<'m>, String> {
        let params = LlamaContextParams::default()
            .with_n_ctx(NonZeroU32::new(CONTEXT_SIZE))
            .with_n_batch(crate::sequence::BATCH as u32)
            .with_n_ubatch(crate::sequence::BATCH as u32);
        let context = self
            .model
            .new_context(backend, params)
            .map_err(|e| format!("The model cannot be started: {e}. Close other apps and try again."))?;
        Ok(Session {
            model: &self.model,
            sequence: Sequence::new(context),
        })
    }
}

/// A loaded model with its context.
pub struct Session<'m> {
    model: &'m LlamaModel,
    sequence: Sequence<'m>,
}

/// Qwen chat format with thinking switched off.
const OPEN_SYSTEM: &str = "<|im_start|>system\n";
const OPEN_USER: &str = "<|im_end|>\n<|im_start|>user\n";
const OPEN_ANSWER: &str = "<|im_end|>\n<|im_start|>assistant\n<think>\n\n</think>\n\n";

impl Session<'_> {
    fn tokenize(&self, text: &str, special: bool) -> Vec<LlamaToken> {
        self.model.vocab().tokenize(text.as_bytes(), false, special)
    }

    /// The prompt's tokens. Foreign text that spells a control token stays
    /// plain text.
    fn chat(&self, system: &str, user: &str) -> Vec<LlamaToken> {
        if !system.contains("<|") && !user.contains("<|") {
            return self.tokenize(&format!("{OPEN_SYSTEM}{system}{OPEN_USER}{user}{OPEN_ANSWER}"), true);
        }
        [
            self.tokenize(OPEN_SYSTEM, true),
            self.tokenize(system, false),
            self.tokenize(OPEN_USER, true),
            self.tokenize(user, false),
            self.tokenize(OPEN_ANSWER, true),
        ]
        .concat()
    }

    pub fn decide(
        &mut self,
        prompt: &Prompt,
        cancel: &AtomicBool,
        on_item: &mut dyn FnMut(usize, &[f64]),
    ) -> Result<(), String> {
        let letters = prompt
            .letters
            .iter()
            .map(|letter| match self.tokenize(letter, false)[..] {
                [token] => Ok(token),
                _ => Err(format!("Option letter \"{letter}\" is not one token")),
            })
            .collect::<Result<Vec<_>, _>>()?;
        if letters.is_empty() {
            return Err("A Decision needs options".into());
        }
        let mut tokens = self.chat(&prompt.system, &prompt.user);
        tokens.extend(self.tokenize("1=", false));
        self.sequence.prompt(&tokens)?;
        for i in 0..prompt.count {
            if cancel.load(Ordering::Relaxed) {
                return Ok(());
            }
            let logits = self.sequence.context.get_logits_ith(-1);
            // Softmax over the letters only: their share of the whole, renormalised.
            let raw: Vec<f64> = letters.iter().map(|t| f64::from(logits[t.0 as usize])).collect();
            let top = raw.iter().copied().fold(f64::NEG_INFINITY, f64::max);
            let exp: Vec<f64> = raw.iter().map(|l| (l - top).exp()).collect();
            let sum: f64 = exp.iter().sum();
            let answer: Vec<f64> = exp.iter().map(|p| p / sum).collect();
            on_item(prompt.first + i, &answer);
            if i + 1 == prompt.count {
                break;
            }
            let best = (1..answer.len()).fold(0, |best, k| if answer[k] > answer[best] { k } else { best });
            let mut next = vec![letters[best]];
            next.extend(self.tokenize(&format!("\n{}=", i + 2), false));
            self.sequence.feed(&next)?;
        }
        Ok(())
    }

    /// Free text (chat answers, translations, an explicit text change): greedy,
    /// stops at the end of the answer or after `max_tokens`.
    pub fn generate(
        &mut self,
        request: &Generate,
        cancel: &AtomicBool,
        on_text: &mut dyn FnMut(&str),
    ) -> Result<String, String> {
        let tokens = self.chat(&request.system, &request.user);
        self.sequence.prompt(&tokens)?;
        let grammar = match &request.json {
            Some(schema) => {
                let gbnf = json_schema_to_grammar(&schema.to_string()).map_err(|e| e.to_string())?;
                Some(LlamaSampler::grammar(self.model, &gbnf, "root").map_err(|e| e.to_string())?)
            }
            None => None,
        };
        let mut sampler = match grammar {
            Some(grammar) => LlamaSampler::chain_simple([grammar, LlamaSampler::greedy()]),
            None => LlamaSampler::chain_simple([LlamaSampler::greedy()]),
        };
        let max = request.max_tokens.unwrap_or(600);
        let vocab = self.model.vocab();
        let mut bytes = Vec::new();
        let mut sent = 0;
        for _ in 0..max {
            if cancel.load(Ordering::Relaxed) {
                break;
            }
            let token = sampler.sample(&self.sequence.context, -1);
            if vocab.is_eog(token) {
                break;
            }
            bytes.extend(vocab.detokenize(&[token], false, true));
            // A character can span several tokens.
            let text = match std::str::from_utf8(&bytes) {
                Ok(text) => text,
                Err(error) => std::str::from_utf8(&bytes[..error.valid_up_to()]).unwrap_or_default(),
            };
            if text.contains("<|im_end|>") {
                break;
            }
            if text.len() > sent {
                on_text(&text[sent..]);
                sent = text.len();
            }
            self.sequence.feed(&[token])?;
        }
        Ok(String::from_utf8_lossy(&bytes[..sent]).trim().to_string())
    }
}
