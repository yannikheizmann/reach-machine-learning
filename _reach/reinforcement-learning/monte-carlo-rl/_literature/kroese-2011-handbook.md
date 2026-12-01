# Handbook of Monte Carlo Methods

The modern comprehensive reference on the whole Monte Carlo toolbox: Dirk Kroese, Thomas Taimre, and Zdravko Botev's 2011 Wiley handbook, the successor to the classic Hammersley–Handscomb monograph.

## What the paper contains

A systematic treatment of everything the method family encompasses: random variable and random process generation, Markov chain and Markov jump process simulation, discrete-event simulation, and the statistical analysis of simulation output. For this branch's purposes, its relevant chapters are the estimation chapters: the plain sample average as the fundamental estimator of an expectation, the analysis of its variance, and the full catalog of variance-reduction devices — importance sampling, in its ordinary and self-normalized (weighted) forms, control variates, conditioning, stratification, splitting. The handbook states plainly what the reinforcement-learning branch keeps rediscovering: importance sampling is unbiased only in its ordinary form, is badly behaved whenever the sampling and target distributions differ substantially, and self-normalization trades a small bias for a large and guaranteed variance reduction. The RL-specific application — reweighting whole episode returns under a behavior policy — is the importance-sampling node's subject; the statistics behind it is documented here.
