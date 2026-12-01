# A Nonparametric Estimate of a Multivariate Density Function

A three-page 1965 note by D. O. Loftsgaarden and C. P. Quesenberry that extends nonparametric density estimation to many dimensions by a simple inversion of the kernel idea: instead of counting samples inside a fixed volume, hold the count fixed and let the volume adapt.

## What the paper contains

The estimate: at a point $x$, find the radius $r_k(x)$ needed to reach the $k$ nearest samples and set the density proportional to $k$ divided by the volume of that ball, $\hat{p}(x) = k / (n\, c_d\, r_k(x)^d)$, with $c_d$ the volume of the unit ball in $\mathbb{R}^d$. Where samples are crowded the radius is short and the density high; where they are sparse it is long and the density low. The authors prove consistency (with $k$ growing sublinearly in $n$) — one of the first multivariate density estimates with a proof, at a time when kernel estimates in high dimension were still awkward. The note is abstract-less and the estimator itself is jagged (it steps whenever neighborhood membership changes) and converges slowly; its lasting importance is twofold: it is the ancestor of every adaptive-bandwidth idea in smoothing, and it is the conceptual bridge from density estimation to nearest-neighbor classification, where the same "look at the $k$ closest points" logic became one of the most-used predictors in machine learning.
