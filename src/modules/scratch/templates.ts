// Quick-start note templates for the Scratchpad.
const day = (d: Date) => d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });

export const TEMPLATES: { id: string; label: string; hint: string; body: (d: Date) => string }[] = [
  {
    id: 'lab',
    label: 'Lab Notes',
    hint: 'Aim, apparatus, procedure, observations, result',
    body: (d) => `# Experiment: <title>

**Date:** ${day(d)} · **Batch:** · **Roll no.:**

## Aim
To …

## Apparatus / Software
- 

## Theory
Key relation:

$$
y = mx + c
$$

## Procedure
1. 
2. 
3. 

## Observations
| # | Input | Output | Remarks |
|---|-------|--------|---------|
| 1 |       |        |         |
| 2 |       |        |         |

## Calculations


## Result
The experiment was performed and …

## Precautions / Viva notes
- `,
  },
  {
    id: 'cheat',
    label: 'Cheat Sheet',
    hint: 'Formulas, definitions, commands at a glance',
    body: () => `# Cheat Sheet: <subject>

## Key formulas
- Quadratic roots: $x = \\frac{-b \\pm \\sqrt{b^2 - 4ac}}{2a}$
- 

## Definitions
- **Term**: meaning

## Commands / syntax
\`\`\`
command --flag value
\`\`\`

## Gotchas
- `,
  },
  {
    id: 'todo',
    label: 'Todo',
    hint: 'Checklist for today, this week, later',
    body: (d) => `# Todo · ${day(d)}

## Today
- [ ] 
- [ ] 

## This week
- [ ] 

## Later
- [ ] `,
  },
];
