//! macOS spelling through `NSSpellChecker`, asynchronous: the answer comes on
//! a thread of the system's.

use std::ptr::NonNull;

use block2::RcBlock;
use objc2::rc::Retained;
use objc2::runtime::AnyObject;
use objc2_app_kit::{NSSpellChecker, NSTextCheckingOrthographyKey};
use objc2_foundation::{
    NSArray, NSDictionary, NSInteger, NSOrthography, NSRange, NSString, NSTextCheckingResult,
    NSTextCheckingType,
};

use crate::spell::{Answer, Answers, Job, Speller};

pub struct MacSpeller {
    checker: Retained<NSSpellChecker>,
    /// Keeps "ignore word" choices of this surface apart from other documents.
    tag: NSInteger,
    languages: Vec<String>,
}

impl MacSpeller {
    pub fn new() -> Self {
        let checker = NSSpellChecker::sharedSpellChecker();
        let languages = checker
            .availableLanguages()
            .iter()
            .map(|l| l.to_string())
            .collect();
        Self {
            checker,
            tag: NSSpellChecker::uniqueSpellDocumentTag(),
            languages,
        }
    }
}

impl Speller for MacSpeller {
    fn dictionary(&self, lang: &str) -> Option<String> {
        let lang = lang.split(['-', '_']).next()?.to_ascii_lowercase();
        let regional = format!("{lang}_");
        self.languages
            .iter()
            .find(|l| **l == lang)
            .or_else(|| self.languages.iter().find(|l| l.starts_with(&regional)))
            .cloned()
    }

    fn check(&self, job: Job, answers: Answers) {
        let text = NSString::from_str(&job.text);
        let range = NSRange::new(0, job.text.encode_utf16().count());
        // The Variant's language, not the one the system would guess.
        let orthography =
            NSOrthography::defaultOrthographyForLanguage(&NSString::from_str(&job.dictionary));
        // SAFETY: the key is a constant of AppKit's.
        let key = unsafe { NSTextCheckingOrthographyKey };
        let value: &AnyObject = &orthography;
        let options = NSDictionary::from_slices(&[key], &[value]);
        let done = RcBlock::new(
            move |_: NSInteger,
                  results: NonNull<NSArray<NSTextCheckingResult>>,
                  _: NonNull<NSOrthography>,
                  _: NSInteger| {
                // SAFETY: AppKit passes a live array to the handler.
                let results = unsafe { results.as_ref() };
                let misspelled = results
                    .iter()
                    .filter(|r| r.resultType() == NSTextCheckingType::Spelling)
                    .map(|r| {
                        let range = r.range();
                        range.location..range.location + range.length
                    })
                    .collect();
                if let Ok(mut answers) = answers.lock() {
                    answers.push(Answer {
                        job: job.clone(),
                        misspelled,
                    });
                }
            },
        );
        // SAFETY: the options hold an NSOrthography under its own key, and the
        // handler only touches what it owns.
        unsafe {
            self.checker
                .requestCheckingOfString_range_types_options_inSpellDocumentWithTag_completionHandler(
                    &text,
                    range,
                    NSTextCheckingType::Spelling.0,
                    Some(&options),
                    self.tag,
                    Some(&done),
                );
        }
    }

    fn guesses(&self, word: &str, dictionary: &str) -> Vec<String> {
        let text = NSString::from_str(word);
        let range = NSRange::new(0, word.encode_utf16().count());
        self.checker
            .guessesForWordRange_inString_language_inSpellDocumentWithTag(
                range,
                &text,
                Some(&NSString::from_str(dictionary)),
                self.tag,
            )
            .map_or_else(Vec::new, |g| g.iter().map(|s| s.to_string()).collect())
    }

    fn learn(&self, word: &str) {
        self.checker.learnWord(&NSString::from_str(word));
    }
}
