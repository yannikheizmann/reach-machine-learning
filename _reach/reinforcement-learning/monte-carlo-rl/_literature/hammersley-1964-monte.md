# Monte Carlo Methods

The classic monograph that first organized the method family into a coherent subject: John Hammersley and David Handscomb, 1964, in Methuen's series on applied probability and statistics.

## What the paper contains

The book collects the Monte Carlo toolkit as it existed by the early 1960s: uniform and non-uniform random generation, direct estimation of integrals and sums, variance-reduction techniques (importance sampling, control variates, antithetic and stratified sampling), and the use of the method for solving equations and simulation problems. It is the reference that standardized the vocabulary — "raw" Monte Carlo versus variance-reduced Monte Carlo — and the source from which the reinforcement-learning branch inherited two facts in particular: that plain sample averaging is the baseline estimator of any expectation, and that reweighting samples by a likelihood ratio (importance sampling) is the canonical way to make samples from one distribution inform another, at the price of a variance penalty that grows with how much the two distributions differ. The modern comprehensive treatment of the same material is the Kroese–Taimre–Botev handbook, filed alongside it.
