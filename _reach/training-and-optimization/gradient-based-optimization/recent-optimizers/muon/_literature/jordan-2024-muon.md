# Muon: An Optimizer for Hidden Layers in Neural Networks

The defining record of the Muon optimizer: a self-published writeup by
Keller Jordan (with contributors Yuchen Jin, Vlado Boza, Jiacheng You, Franz
Cesista, Laker Newhouse and Jeremy Bernstein), released December 8, 2024,
that defines the algorithm, derives its design, and argues the evidential
standard under which it should be believed. It has no journal or conference
venue; this post is the citation the authors themselves distribute.

## What the writeup contains

The algorithm in full: SGD with Nesterov momentum on each 2D hidden-layer
weight matrix, followed by an orthogonalization of the momentum matrix via
five steps of a tuned Newton-Schulz quintic iteration (coefficients 3.4445,
-4.7750, 2.0315), normalized inputs, bfloat16 arithmetic, sub-1% FLOP
overhead at both nanoGPT and Llama-405B scales. The derivation shows the
iteration acts only on singular values and that the result approximates the
polar factor — the nearest semi-orthogonal matrix to the momentum — with
the empirical motivation that momentum updates of transformer layers are
near low-rank, so orthogonalization amplifies the rare directions. The
lineage is made precise: accumulation-free Shampoo equals the orthogonalized
gradient (Bernstein and Newhouse, 2024), making Muon an instantaneous,
momentum-first Shampoo; predecessors are traced through Orthogonal-SGDM
(Tuddenham et al., 2022, momentum placed after orthogonalization and beaten
by tuned SGD-momentum) and stochastic spectral descent (Carlson et al.,
2015-2016, SVD-based, no momentum). Results are the speedrun records:
NanoGPT +35%, persisted through twelve subsequent records by seven
researchers, and the CIFAR-10 airbench record lowered from 3.3 to 2.6
A100-seconds. The closing section is a methodological argument: the
optimizer literature is a graveyard of undertuned-baseline claims, and the
remedy is competitive tasks, where the baseline is the prior record held by
people who know how to tune AdamW, and a spurious win can be reverted by
anyone who beats it without the new method. Open questions are listed
honestly: scaling beyond 20B parameters and a trillion tokens, distributing
the Newton-Schulz iteration across clusters, and behavior under fine-tuning
and reinforcement learning — all unproven at time of publication.
