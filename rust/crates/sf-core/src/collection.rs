use crate::error::{CoreError, Result};
use crate::storage::{CollectionName, StorageAdapter};
use crate::validation::Validate;
use serde::de::DeserializeOwned;
use serde::Serialize;
use serde_json::Value;
use std::marker::PhantomData;
use std::sync::Arc;

pub trait Entity {
    fn entity_id(&self) -> String;
}

pub fn parse_value<T>(value: &Value) -> Result<T>
where
    T: DeserializeOwned + Validate,
{
    let parsed: T = serde_json::from_value(value.clone())
        .map_err(|error| CoreError::validation(error.to_string()))?;
    parsed.validate()?;
    Ok(parsed)
}

pub struct Collection<T: Entity> {
    adapter: Arc<dyn StorageAdapter>,
    name: CollectionName,
    marker: PhantomData<fn() -> T>,
}

impl<T: Entity> Clone for Collection<T> {
    fn clone(&self) -> Self {
        Self {
            adapter: Arc::clone(&self.adapter),
            name: self.name,
            marker: PhantomData,
        }
    }
}

impl<T: Entity + DeserializeOwned + Serialize + Validate> Collection<T> {
    pub fn new(adapter: Arc<dyn StorageAdapter>, name: CollectionName) -> Self {
        Self {
            adapter,
            name,
            marker: PhantomData,
        }
    }

    pub fn name(&self) -> CollectionName {
        self.name
    }

    pub fn get(&self, id: &str) -> Result<Option<T>> {
        match self.adapter.get(self.name, id)? {
            None => Ok(None),
            Some(raw) => Ok(Some(parse_value(&raw)?)),
        }
    }

    pub fn list(&self) -> Result<Vec<T>> {
        self.adapter
            .list(self.name)?
            .iter()
            .map(parse_value)
            .collect()
    }

    pub fn save(&self, entity: &T) -> Result<()> {
        entity.validate()?;
        let value = serde_json::to_value(entity)?;
        self.adapter.put(self.name, &entity.entity_id(), &value)
    }

    pub fn delete(&self, id: &str) -> Result<()> {
        self.adapter.delete(self.name, id)
    }

    pub fn clear(&self) -> Result<()> {
        self.adapter.clear(self.name)
    }
}
