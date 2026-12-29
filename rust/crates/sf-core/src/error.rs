use std::fmt;

#[derive(Debug)]
pub enum CoreError {
    Io(String),
    Json(String),
    Validation(String),
    Import(String),
}

impl CoreError {
    pub fn validation(message: impl Into<String>) -> Self {
        CoreError::Validation(message.into())
    }

    pub fn import(message: impl Into<String>) -> Self {
        CoreError::Import(message.into())
    }

    pub fn io(error: impl fmt::Display) -> Self {
        CoreError::Io(error.to_string())
    }
}

impl fmt::Display for CoreError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            CoreError::Io(message) => write!(f, "{message}"),
            CoreError::Json(message) => write!(f, "{message}"),
            CoreError::Validation(message) => write!(f, "{message}"),
            CoreError::Import(message) => write!(f, "{message}"),
        }
    }
}

impl std::error::Error for CoreError {}

impl From<serde_json::Error> for CoreError {
    fn from(error: serde_json::Error) -> Self {
        CoreError::Json(error.to_string())
    }
}

impl From<std::io::Error> for CoreError {
    fn from(error: std::io::Error) -> Self {
        CoreError::Io(error.to_string())
    }
}

pub type Result<T> = std::result::Result<T, CoreError>;
