# GOAL — a complete encyclopedia of machine learning

This is the binding goal document. It must be **always remembered
and absolutely present**: re-read it before every phase and before
every node; all instructions in it are followed. The agent that
starts with this document is the **orchestrator** — it holds full
responsibility for the whole graph (see *Orchestration* below).

---

## What this project is

A **COMPLETE encyclopedia of the whole field of machine learning**.
Every keyword gets a node and is explained in detail — cross
validation, loss, Euclidean distance, backpropagation, GNNs,
node-level classification for GNNs, edge-level tasks, convolutional
GNNs, mixture of experts, and so on, and so on. **Nodes are not
just topics — they are also keywords to be explained.** The result
should be really, really thorough and complete.

**This should explain ML to EVERYONE.** The reader is anyone who
has pretty much no idea. Every explanation therefore starts from a
high level — broad first, then going into detail. The deeper one
gets in the tree, the deeper one already is in the topic, so
openings may start less high-level there — but generally: top
down, always.

There was a previous attempt at this project. It was deleted.
Do not repeat it. Its failures, which this document exists to
prevent:

- the role of each entry was unclear;
- the summary was a short two-sentence thing — not a real summary;
- the structure was not considered upfront and thoroughly.

---

## The role of each entry has to be clear

- **Grouping nodes** — folders that are *not* a keyword themselves.
  They exist to group their children into one comparable relation:
  "Learning Paradigms" with supervised, unsupervised, … beneath
  it. They are explained (what the group is, what belongs and
  why), but they carry no mathematical body.
- **Keyword / topic nodes** — the heart of the encyclopedia. Name
  is a keyword or research field. The body is a full explanation
  (see the template below).
- **Literature nodes** — the papers, one per BibTeX entry in
  `_literature/`. Not every paper needs a separate `.md` note —
  sometimes the paper's abstract is already enough.

### The name and the summary

- The **name** (the first `#` line) is a keyword or research
  field, not a sentence.
- The **summary** is NOT a short two-sentence thing. It really
  summarizes the research topic and explains it, so that someone
  who has **no idea of it** can understand it.

### The uniform `.meta` template

Every keyword node follows the same clean structure (grouping
nodes skip *Formally*):

```markdown
---
id: <kebab-slug>
---
# <Keyword>

## What it is
The high level: one opening breath. Someone with no idea reads
this and already knows what this is about.

## The idea
The intuition, before any formalism. Why it exists, what problem
it solves, how it works in words.

## Formally
The full mathematical explanation — the definitions, the
objective, the algorithm. Uniform notation (below), nothing
hand-waved.

## In context
Where this sits in the field: what it builds on, what builds on
it, what it competes with. The declared relations (`.edges`) say
this structurally; this section says it in prose.

## Further reading
One line: the defining works live in `_literature/`.
```

**Uniform variable usage is binding.** The same letter always
means the same thing, across every node:

| symbol | meaning |
|---|---|
| $D = \{(x_i, y_i)\}_{i=1}^n$ | a dataset: inputs, labels |
| $f_\theta$ | a model with parameters $\theta$ |
| $\hat{y} = f_\theta(x)$ | a prediction |
| $\mathcal{L}(\theta)$ | a loss / objective |
| $\mathcal{H}$ | a hypothesis space |
| $z, a$ | a pre-activation, an activation (networks) |
| $W, b$ | weights, biases |
| $g, v$ | a graph, a vertex set (graph learning) |

Departures are allowed only where a subfield's established
notation contradicts it — and then the departure is stated.

---

## The structure — considered upfront and thoroughly

The field has **so many disciplines**. The structure is the
single most important decision of this project, and it is made
BEFORE the nodes are written (see the approach, phase 1).

**The sibling rule: all children of a node should have a
comparable relation to it.** Having supervised learning and
unsupervised learning next to each other straight from the root
node makes no sense — it would imply a similar relation to the
root as, e.g., deep learning would have as a child of the root.
Such cases are solved by introducing broader grouping nodes:
*Learning Paradigms*, *Algorithm Types* (where deep learning would
then maybe be a child of), and so on. Grouping nodes are really
important — introduce them whenever siblings would otherwise not
be comparable.

**Go deep.** Every keyword can be explained in detail; every
keyword is a node. The tree should reach down to the leaves of the
field — the toys of the old attempt stopped three levels up; this
one does not stop until a reader can walk from "what is learning?"
to "how does a convolutional GNN aggregate over a neighborhood?"
without ever leaving the graph.

---

## Literature — EXTENSIVE research, complete libraries

- Every topic node carries a **complete literature library** in
  its `_literature/` folder. Not a few entries — the field.
- Bibliography is gathered **meticulously**: entries complete and
  well-formed (author, title, year, venue, url/doi), taken from
  official sources, keys meaningful (`vaswani-2017-attention`,
  not `vaswani17`).
- A paper-specific `<key>.md` note is written **only if** the
  abstract might not conclude it well enough — sometimes the
  abstract is already enough; do not pad.

---

## The approach

### Phase 1 — the rough end-to-end plan

Grasp MOSTLY the full breadth of the whole field. Read surveys,
read papers, add keywords to the plan on what to expand, and
really, really, REALLY go into the nooks and crannies of this
field. **This preparation step alone can take hours.** While
doing so, lay out a rough plan of the whole graph, occasionally
introducing grouping terms to group children.

The sketch is the folder structure itself: write the skeleton,
compile it, review it with `reach --tree`, `reach_tree`, and
`reach_neighbors`; re-read the sibling rule and move nodes until
the outline is right. (If sketching would benefit from further
MCP tooling, note the gap and request it — do not stall the plan
waiting for it.)

### Phase 2 — the skeleton

The complete outlook/overview: an **empty folder skeleton** in
place — every planned node a folder with its `.meta` (id + `#`
title), literature folders reserved, grouping nodes marked.
The skeleton compiles clean (`reach_check` reports no structural
warnings).

### Phase 3 — each node, independently

For each node, in dependency order that respects focus:

1. Gather a **COMPLETE literature overview** for that topic;
   summarize papers in a paper-specific `.md` where the abstract
   is not enough; gather the BibTeX entries meticulously and
   ensure they are complete and well-formed.
2. From that, write the **detailed summary and explanation** of
   the whole topic / group / keyword, following the uniform
   template and the notation table.
3. Subtopics or subkeywords that come up that were not planned
   initially: **simply add them and investigate them too.** The
   skeleton is a living plan, not a contract.
4. Declare the relations in `.edges` as the writing reveals them
   (`informs`, `reuses`, `limits`, …) and run `reach_check` after
   every structural change until it reports clean.

### Phase 4 — diagrams

For a lot of topics, visualizations make sense. A **separate Opus
5.5 agent is used specifically for that — and ONLY for that**:
creating nice visualizations that are precise, really conform to
the common style and the mathematical notation of this notebook,
and really bring a benefit. Style reference:
https://github.com/cathrynlavery/diagram-design

Everything else — planning, research, writing, orchestration —
runs on GLM 5.3.

### Phase 5 — verification

`reach_check` reports clean; the warnings list is empty; the
rendered webapp is walked: no truncated titles, no empty panes,
no dangling strands, no incomplete literature bundles.

---

## Orchestration

- The agent reading this is the **orchestrator**. It overviews the
  whole progress and holds **full responsibility** for the graph:
  plan, structure, quality, conformance, and completion.
- For each task / node / research unit, **subagents are used and
  orchestrated correctly**, creating the whole graph. One
  subagent per focused unit of work; the orchestrator never
  abandons the overview.
- **The goal is always remembered and absolutely present.**
  Re-read this document before every phase and before every
  node's write; all instructions from it are followed. When in
  doubt, the answer is in here.
