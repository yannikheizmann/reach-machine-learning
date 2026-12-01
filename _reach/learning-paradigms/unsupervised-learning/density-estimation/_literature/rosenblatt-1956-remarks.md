# Remarks on Some Nonparametric Estimates of a Density Function

The paper that introduces the modern nonparametric density estimate: Murray Rosenblatt, 1956, proposes estimating a probability density by a moving weighted average of the sample — the first kernel density estimator — and proves its statistical properties.

## What the paper contains

Rosenblatt's estimator replaces the histogram's fixed bins with a smooth window: each observation contributes a bump of a fixed shape around itself, and the estimate at a point is the average of these contributions over a neighborhood whose width is a chosen smoothing parameter. He establishes consistency (the estimate converges to the true density as the sample grows, provided the window shrinks at the right rate) and works out the asymptotic distribution of the estimate, exposing the now-canonical structure in which the smoothing parameter trades bias (window too wide) against variance (window too narrow). The paper is a short, abstract-less note in the Annals; it is cited as the birth of kernel density estimation, six years before Parzen's fuller treatment gave the method its modern form and its name.
