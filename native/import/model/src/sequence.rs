//! The model's one context. Prompts of a batch share a long start (rules,
//! options, examples); what is already evaluated is not evaluated again.
//! Qwen3.5 keeps part of its memory as a recurrent state that cannot be cut
//! back, so a copy of that state is kept at the point where two prompts
//! parted, and the next one continues from there.

use llama_cpp_2::context::LlamaContext;
use llama_cpp_2::context::session::{LlamaStateSeqFlags, SeqState};
use llama_cpp_2::llama_batch::LlamaBatch;
use llama_cpp_2::token::LlamaToken;

pub const BATCH: usize = 512;

pub struct Sequence<'m> {
    pub context: LlamaContext<'m>,
    /// What the context holds, token by token.
    held: Vec<LlamaToken>,
    /// Recurrent state after the first `len` held tokens.
    checkpoint: Option<(usize, SeqState)>,
    batch: LlamaBatch<'static>,
}

fn common(a: &[LlamaToken], b: &[LlamaToken]) -> usize {
    a.iter().zip(b).take_while(|(x, y)| x == y).count()
}

/// Shorter shared starts are not worth a copy of the state.
const WORTH_KEEPING: usize = 64;

impl<'m> Sequence<'m> {
    pub fn new(context: LlamaContext<'m>) -> Self {
        Sequence {
            context,
            held: Vec::new(),
            checkpoint: None,
            batch: LlamaBatch::new(BATCH, 1),
        }
    }

    fn clear(&mut self) {
        self.context.clear_kv_cache();
        self.held.clear();
    }

    /// Evaluate `tokens` after what is held; the last one gets logits.
    pub fn feed(&mut self, tokens: &[LlamaToken]) -> Result<(), String> {
        let room = self.context.n_ctx() as usize;
        if self.held.len() + tokens.len() > room {
            return Err("The text is too long for the model".into());
        }
        let total = tokens.len();
        for (n, chunk) in tokens.chunks(BATCH).enumerate() {
            self.batch.clear();
            for (i, token) in chunk.iter().enumerate() {
                let at = n * BATCH + i;
                let position = i32::try_from(self.held.len()).map_err(|e| e.to_string())?;
                self.batch
                    .add(*token, position, &[0], at + 1 == total)
                    .map_err(|e| e.to_string())?;
                self.held.push(*token);
            }
            if let Err(error) = self.context.decode(&mut self.batch) {
                self.clear();
                self.checkpoint = None;
                return Err(format!("The model failed: {error}"));
            }
        }
        Ok(())
    }

    /// Set the context to a whole prompt, reusing what it can.
    pub fn prompt(&mut self, tokens: &[LlamaToken]) -> Result<(), String> {
        // At least the last token is evaluated again, so it has logits.
        let shared = common(&self.held, tokens).min(tokens.len().saturating_sub(1));
        let from = self.rewind(tokens)?;
        // Keep a checkpoint where this prompt left the one before.
        if shared >= WORTH_KEEPING && shared >= from + WORTH_KEEPING {
            self.feed(&tokens[from..shared])?;
            let state = self
                .context
                .state_seq_get(0, LlamaStateSeqFlags::PARTIAL_ONLY)
                .map_err(|e| e.to_string())?;
            self.checkpoint = Some((shared, state));
            self.feed(&tokens[shared..])
        } else {
            self.feed(&tokens[from..])
        }
    }

    /// Cut the context back to the checkpoint when `tokens` starts with it,
    /// else empty it. Returns how many tokens are held.
    fn rewind(&mut self, tokens: &[LlamaToken]) -> Result<usize, String> {
        if let Some((len, state)) = &self.checkpoint {
            let len = *len;
            if len < tokens.len() && common(&self.held, tokens) >= len {
                let restored = self.context.state_seq_set(state, 0).is_ok()
                    && self
                        .context
                        .clear_kv_cache_seq(Some(0), Some(len as u32), None)
                        .unwrap_or(false);
                if restored {
                    self.held.truncate(len);
                    return Ok(len);
                }
            }
        }
        self.checkpoint = None;
        self.clear();
        Ok(0)
    }
}
