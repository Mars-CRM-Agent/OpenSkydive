// The built-in vocabulary the apps send, before and after the product words were added (Vocabulary.swift,
// Vocabulary.cs; test/vocabulary-builtin.test.js keeps NEW and both apps in step). The bench compares them.
export const OLD = [
  "OpenSkydive", "Device Hub", "文件传输助手", "剪映", "微信", "WeChat", "iPhone", "iPad",
  "Claude", "Claude Code", "Codex", "Antigravity", "Cursor", "Safari", "Finder", "Terminal",
  "Xcode", "Figma", "Slack", "Notion", "Calculator",
];
export const PRODUCT = ["Mars", "MarsDataAI", "Mars Voice", "Orca", "Pinterest"];
export const NEW = [...PRODUCT, ...OLD];
export const VOCAB = { old: OLD, new: NEW, none: [] };
