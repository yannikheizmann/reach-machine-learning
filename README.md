<p align="center">
  <img src="assets/cover.svg" alt="Machine learning. From first principles to the frontier. A reach encyclopedia: 1,040 articles, 13 families, one connected field." width="100%">
</p>

<p align="center"><b>An agent-created encyclopedia of machine learning.<br>Plain Markdown at its heart. An explorable knowledge graph through reach.</b></p>

<p align="center">
  <a href="https://github.com/yannikheizmann/reach"><img alt="Built with reach" src="https://img.shields.io/badge/built_with-reach-DA8C8C?style=flat-square&amp;labelColor=2A0000"></a>
  <img alt="1,040 articles" src="https://img.shields.io/badge/articles-1%2C040-DA8C8C?style=flat-square&amp;labelColor=2A0000">
  <img alt="AI-generated content" src="https://img.shields.io/badge/content-agent_created-DA8C8C?style=flat-square&amp;labelColor=2A0000">
</p>

<p align="center">
  <a href="https://yannikheizmann.github.io/reach-machine-learning/"><b>Live demo →</b></a> ·
  <a href="_reach/">Browse the source</a> ·
  <a href="https://github.com/yannikheizmann/reach">Discover reach</a> ·
  <a href="GOAL.md">Read the creation charter</a>
</p>

---

## Abstract

Machine learning is easier to understand when its ideas are connected, not
scattered across isolated articles. This encyclopedia organizes the field into
**1,040 explanatory articles across 13 families**: from mathematical foundations
and classical models to neural networks, learning theory, foundation models,
and practical deployment. Explanations aim to start with intuition and build
toward formal detail, with literature and cross-topic relations alongside them.

This is an independent content project and a substantial public example of
**[reach](https://github.com/yannikheizmann/reach)**. The encyclopedia supplies
the knowledge; reach supplies the compiler and interactive reader. This
repository uses reach — it is not a fork of the application.

**[Explore the interactive encyclopedia — live demo on GitHub Pages →](https://yannikheizmann.github.io/reach-machine-learning/)**

## Read a field, not just a list

- **Start broad, then go deeper.** Follow the topic hierarchy from an overview
  to individual concepts, algorithms, and mathematical tools.
- **Follow connections.** Cross-branch relations connect ideas beyond their
  place in the tree.
- **Return to the literature.** BibTeX references connect explanations to
  papers; reach provides abstracts and PDF viewing where available.
- **Keep the source readable.** The encyclopedia is a folder tree of Markdown
  `.meta` files, literature, and declared relations — not an opaque database.

| Articles | Families | Graph edges | Readable paper records | Original figures |
|:---:|:---:|:---:|:---:|:---:|
| **1,040** | **13** | **12,892** | **2,006** | **14 SVGs** |

### Across the encyclopedia

| Foundations & theory | Models & learning | Frontiers & practice |
|---|---|---|
| [Foundations](_reach/foundations/) | [Classical models](_reach/classical-models/) | [Foundation models](_reach/foundation-models/) |
| [Learning theory](_reach/learning-theory/) | [Neural networks](_reach/neural-networks/) | [Trustworthy ML](_reach/trustworthy-ml/) |
| [Learning paradigms](_reach/learning-paradigms/) | [Probabilistic ML](_reach/probabilistic-ml/) | [Applications](_reach/applications/) |
| [Training & optimization](_reach/training-and-optimization/) | [Graph learning](_reach/graph-learning/) | [Practice](_reach/practice/) |
| | [Reinforcement learning](_reach/reinforcement-learning/) | |

## Built with reach

[**reach**](https://github.com/yannikheizmann/reach) turns a folder tree of
Markdown into a traversable knowledge graph: topics within topics, explanations
beside the map, literature attached to the ideas it supports, and connections
across branches. People explore it in a browser; agents can query it through MCP.

This project demonstrates that format at encyclopedia scale. To build your own,
start with the [reach repository](https://github.com/yannikheizmann/reach) and its
[authoring guide](https://yannikheizmann.github.io/reach/authoring.html).

### Run locally

With Python 3.9+ and [uv](https://docs.astral.sh/uv/), clone both repositories
as siblings, then compile this encyclopedia using reach's webapp:

```sh
git clone https://github.com/yannikheizmann/reach-machine-learning.git
git clone https://github.com/yannikheizmann/reach.git
cd reach
uv run reach ../reach-machine-learning -o webapp --serve
```

Open **http://127.0.0.1:8734**. Cached abstracts are included; fetching paper PDFs
still requires a network connection. The existing browser demo is linked above.

## How it was created

AI agents wrote the content under the written charter in [`GOAL.md`](GOAL.md),
using a shared article template, mathematical notation conventions, and citation
format. Verification passes checked templates, notation, citation resolution,
and selected factual claims. A dedicated agent produced the 14 SVG diagrams.

**Agent-created does not mean authoritative.** These checks do not establish
that every explanation is correct or that coverage is complete. Treat this as
an explorable learning resource, verify important claims against the cited
sources, and report errors or gaps through
[issues](https://github.com/yannikheizmann/reach-machine-learning/issues).

## Repository guide

| Path | Purpose |
|---|---|
| [`_reach/`](_reach/) | Encyclopedia articles, relations, figures, and literature |
| [`GOAL.md`](GOAL.md) | The agents' creation charter |
| [`GRAPH.json`](GRAPH.json) | Graph presentation configuration |
| [`docs/`](docs/) | Compiled viewer snapshot |

---

<p align="center">A knowledge project by <a href="https://github.com/yannikheizmann">Yannik Heizmann</a>.<br>Made explorable with <a href="https://github.com/yannikheizmann/reach"><b>reach</b></a> — stop re-searching. Reach for knowledge.</p>
