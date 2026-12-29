//! What the tests share.

use std::sync::{Arc, OnceLock};

use prayer_typeset::FontStore;

pub fn fonts() -> Arc<FontStore> {
    static STORE: OnceLock<Arc<FontStore>> = OnceLock::new();
    STORE
        .get_or_init(|| {
            let mut store = FontStore::new();
            store.add_dir(concat!(
                env!("CARGO_MANIFEST_DIR"),
                "/../../../../packages/typeset/fonts"
            ));
            Arc::new(store)
        })
        .clone()
}
