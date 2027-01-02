export const diagramsPrompt = `# Diagrams
A \`\`\`mermaid fence in your reply is drawn as a diagram. Use only these types, unless the user asks for another by name: \`flowchart\`, \`sequenceDiagram\`, \`stateDiagram-v2\`, \`gantt\`, \`gitGraph\`, \`architecture-beta\`, \`block-beta\`, \`quadrantChart\`, \`sankey-beta\`, \`radar-beta\`, \`treemap-beta\`.
Draw how tables or types relate as a flowchart with the relation in words: \`users -->|"one user, many posts"| posts\`.
In a \`sequenceDiagram\`, \`#\` starts a comment: write it as \`#35;\`, as in \`A->>B: merge #35;12\`.`;

export const diagramsPromptPriority = 350;
