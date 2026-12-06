use std::collections::VecDeque;

const MAX_LINES: usize = 20;
const MAX_BYTES: usize = 4096;

#[derive(Default)]
pub struct Tail {
    lines: VecDeque<String>,
    bytes: usize,
}

impl Tail {
    pub fn push(&mut self, line: &str) {
        let line = line.trim_end_matches(['\n', '\r']);
        let mut start = line.len().saturating_sub(MAX_BYTES);
        while !line.is_char_boundary(start) {
            start += 1;
        }
        let line = line[start..].to_owned();
        self.bytes += line.len();
        self.lines.push_back(line);
        while self.lines.len() > MAX_LINES || self.bytes > MAX_BYTES {
            if let Some(dropped) = self.lines.pop_front() {
                self.bytes -= dropped.len();
            }
        }
    }

    pub fn text(&self) -> String {
        self.lines.iter().map(|line| format!("{line}\n")).collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn it_keeps_the_last_twenty_lines() {
        let mut tail = Tail::default();
        for n in 1..=25 {
            tail.push(&format!("line {n}\n"));
        }
        let text = tail.text();
        assert!(text.starts_with("line 6\n"), "{text}");
        assert!(text.ends_with("line 25\n"), "{text}");
    }

    #[test]
    fn it_keeps_at_most_four_kilobytes() {
        let mut tail = Tail::default();
        tail.push(&"a".repeat(3000));
        tail.push(&"b".repeat(3000));
        assert_eq!(tail.text(), format!("{}\n", "b".repeat(3000)));
        tail.push(&format!("{}é", "c".repeat(5000)));
        let text = tail.text();
        assert!(text.len() <= MAX_BYTES + 1, "{}", text.len());
        assert!(text.ends_with("cé\n"));
    }
}
