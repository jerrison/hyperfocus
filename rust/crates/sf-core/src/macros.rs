macro_rules! impl_entity_id {
    ($ty:ty) => {
        impl $crate::collection::Entity for $ty {
            fn entity_id(&self) -> String {
                self.id.to_string()
            }
        }
    };
}
