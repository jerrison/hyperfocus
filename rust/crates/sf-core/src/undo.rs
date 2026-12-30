//! Snapshot-based undo/redo history for plan entities (port of `undo.ts`
//! adapted to Rust's owned data: each entry stores the before/after state of
//! the plan collections instead of closures).

use crate::domain::{Block, Goal, Milestone, Season, SeasonPlan, Subtask, Task};
use crate::ids::BlockId;

pub const UNDO_HISTORY_LIMIT: usize = 10;

#[derive(Clone, Debug, Default, PartialEq)]
pub struct PlanSnapshot {
    pub blocks: Vec<Block>,
    pub tasks: Vec<Task>,
    pub subtasks: Vec<Subtask>,
    pub goals: Vec<Goal>,
    pub milestones: Vec<Milestone>,
    pub seasons: Vec<Season>,
    pub season_plans: Vec<SeasonPlan>,
}

#[derive(Clone, Debug)]
pub struct UndoEntry {
    pub id: String,
    pub description: String,
    pub before: PlanSnapshot,
    pub after: PlanSnapshot,
}

impl UndoEntry {
    pub fn block_ids(&self) -> Vec<BlockId> {
        let mut ids: Vec<BlockId> = Vec::new();
        for block in self.before.blocks.iter().chain(self.after.blocks.iter()) {
            if !ids.contains(&block.id) {
                ids.push(block.id);
            }
        }
        ids
    }
}

#[derive(Clone, Debug)]
pub struct UndoHistory {
    undo_stack: Vec<UndoEntry>,
    redo_stack: Vec<UndoEntry>,
    limit: usize,
}

impl Default for UndoHistory {
    fn default() -> Self {
        Self::new()
    }
}

impl UndoHistory {
    pub fn new() -> Self {
        Self {
            undo_stack: Vec::new(),
            redo_stack: Vec::new(),
            limit: UNDO_HISTORY_LIMIT,
        }
    }

    pub fn with_limit(limit: usize) -> Self {
        Self {
            undo_stack: Vec::new(),
            redo_stack: Vec::new(),
            limit,
        }
    }

    pub fn push(&mut self, description: impl Into<String>, before: PlanSnapshot, after: PlanSnapshot) {
        let entry = UndoEntry {
            id: uuid::Uuid::new_v4().to_string(),
            description: description.into(),
            before,
            after,
        };
        self.undo_stack.push(entry);
        if self.undo_stack.len() > self.limit {
            self.undo_stack.remove(0);
        }
        self.redo_stack.clear();
    }

    pub fn can_undo(&self) -> bool {
        !self.undo_stack.is_empty()
    }

    pub fn can_redo(&self) -> bool {
        !self.redo_stack.is_empty()
    }

    pub fn undo_size(&self) -> usize {
        self.undo_stack.len()
    }

    pub fn redo_size(&self) -> usize {
        self.redo_stack.len()
    }

    pub fn peek_undo(&self) -> Option<&UndoEntry> {
        self.undo_stack.last()
    }

    pub fn peek_redo(&self) -> Option<&UndoEntry> {
        self.redo_stack.last()
    }

    pub fn undo(&mut self) -> Option<UndoEntry> {
        let entry = self.undo_stack.pop()?;
        self.redo_stack.push(entry.clone());
        Some(entry)
    }

    pub fn redo(&mut self) -> Option<UndoEntry> {
        let entry = self.redo_stack.pop()?;
        self.undo_stack.push(entry.clone());
        Some(entry)
    }

    pub fn clear(&mut self) {
        self.undo_stack.clear();
        self.redo_stack.clear();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_ten_entries_and_moves_between_stacks() {
        let mut history = UndoHistory::new();
        for index in 0..12 {
            history.push(format!("step {index}"), PlanSnapshot::default(), PlanSnapshot::default());
        }
        assert_eq!(history.undo_size(), UNDO_HISTORY_LIMIT);
        assert_eq!(history.peek_undo().unwrap().description, "step 11");
        let entry = history.undo().unwrap();
        assert_eq!(entry.description, "step 11");
        assert!(history.can_redo());
        assert_eq!(history.redo_size(), 1);
        let redone = history.redo().unwrap();
        assert_eq!(redone.description, "step 11");
        assert!(!history.can_redo());
        history.push("new", PlanSnapshot::default(), PlanSnapshot::default());
        assert!(!history.can_redo());
        history.clear();
        assert!(!history.can_undo());
    }
}
