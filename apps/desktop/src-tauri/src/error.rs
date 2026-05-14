use serde::Serialize;

#[derive(Debug, Serialize)]
pub struct AppError {
    pub code: &'static str,
    pub message: String,
}

impl AppError {
    pub fn new(code: &'static str, message: impl ToString) -> Self {
        Self { code, message: message.to_string() }
    }
    pub fn io(message: impl ToString) -> Self { Self::new("io_error", message) }
    pub fn ssh(message: impl ToString) -> Self { Self::new("ssh_error", message) }
    pub fn parse(message: impl ToString) -> Self { Self::new("parse_error", message) }
}

impl From<std::io::Error> for AppError {
    fn from(e: std::io::Error) -> Self { Self::io(e) }
}
