# The Monte Carlo Method

The short note that gave the method its name: Nicholas Metropolis and Stanisław Ulam, 1949, describing the estimation of intractable quantities — integrals, operator equations, probability of complex events — by averaging many random samples instead of computing them exactly.

## What the paper contains

Metropolis and Ulam frame what they call "the Monte Carlo method" as a general statistical device: whenever a deterministic quantity can be reinterpreted as the expected value of a random variable that can be *sampled*, repeated sampling plus plain averaging yields an estimate whose error shrinks with sample size, independent of the dimension or complexity of the underlying problem. The name was the coin-flipping casino of Monaco, chosen by Metropolis for the role of chance in the scheme. The paper's context was nuclear physics at Los Alamos, but the device it names — sample, average, and let the law of large numbers do the computing — is the same one this branch applies to expected returns in reinforcement learning, where the samples are whole episodes of experience.
