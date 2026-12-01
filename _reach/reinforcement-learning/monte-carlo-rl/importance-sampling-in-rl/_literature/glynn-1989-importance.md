# Importance Sampling for Stochastic Simulations

The classic modern formal treatment of importance sampling for simulation: Peter Glynn and Donald Iglehart, Management Science, 1989 — the reference that stated the estimators and their variance behavior with the generality the method needed.

## What the paper contains

Glynn and Iglehart develop importance sampling for the outputs of stochastic simulation — in particular for Markov chains and regenerative processes, which is precisely the structure of reinforcement learning's episodes. The paper gives the change-of-measure identity for path functionals (expectations of quantities observed along simulated trajectories, reweighted by trajectory likelihood ratios), the conditions under which the reweighted estimators are consistent, and the variance analysis that the RL literature keeps re-encountering: the ordinary estimator is unbiased but its variance is governed by the second moment of the likelihood ratio, which is unbounded whenever the sampling and target distributions put widely different masses on the same paths, and the self-normalized (weighted) estimator trades a small bias for a large variance reduction. The RL-specific versions — reweighting whole episode returns under a behavior policy — inherit exactly this structure, with the per-step action-probability ratios replacing the general path-density ratio.
