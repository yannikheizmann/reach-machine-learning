# Methods of Reducing Sample Size in Monte Carlo Computations

The recognized origin of importance sampling: Herman Kahn and Andrew Marshall, RAND Corporation, 1953 — a systematic study of how to make a Monte Carlo estimate of a fixed quality with fewer samples, by sampling from a distribution other than the one being averaged over.

## What the paper contains

Kahn and Marshall take the practical simulation problem — an expectation over a distribution that is expensive or ill-suited to sample — and work out the general fix: sample from a tractable substitute distribution and reweight each sample by the likelihood ratio between the target and the substitute. The paper's contribution is the engineering calculus around that move: how to choose the substitute so the variance actually shrinks (it can just as easily grow), how the ratio bounds behave, and where the method breaks — including the fundamental hazard that reweighting by ratios of probabilities produces weights with heavy tails and correspondingly unstable estimates. Every off-policy estimator in reinforcement learning — ordinary, weighted, per-decision importance sampling — is a descendant of this construction, with whole action sequences in place of single draws.
