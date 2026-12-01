# On the Generalized Distance in Statistics

The founding paper of the Mahalanobis distance: a 1936 note in which P. C. Mahalanobis, working on anthropometric surveys of human populations, replaces raw coordinate differences with differences scaled by the population's variances and covariances.

## What the paper contains

Motivated by comparing measurements between (and within) caste groups in India, Mahalanobis observes that Euclidean-style comparisons of multivariate measurements are meaningless when the measurements have different natural spreads and are mutually correlated. He proposes measuring the distance of an observation from a population in units of the population's own scatter: the quadratic form $(x - \mu)^{\top} \Sigma^{-1} (x - \mu)$, built from the mean vector and the dispersion (correlation) matrix, which he calls the "generalized distance" $D^2$. He works the statistic out for the correlation matrix's principal axes, connects it to the geometry of the multivariate normal, and discusses how to estimate the needed dispersions from samples. The paper is short and pre-abstract-era; it survives as the origin of every covariance-weighted distance — multivariate outlier scores, Gaussian classifier contours, and learned Mahalanobis metrics — treated in the *Mahalanobis Distance* node.
