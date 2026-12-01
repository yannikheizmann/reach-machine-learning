# Untersuchungen zu Dynamischen Neuronalen Netzen (Studies on Dynamic Neural Networks)

Hochreiter's 1991 diploma thesis at the Technical University of
Munich — the first rigorous analysis of the vanishing gradient
problem in recurrent networks, and the origin of the ideas that
became the LSTM.

The thesis dissects what happens to error signals as they
propagate backward through the unfolded recurrence, showing that
the product of layer-wise Jacobians either decays exponentially
or grows exponentially with the number of steps: with saturating
nonlinearities the useful error span collapses to roughly five
to ten steps, so plain gradient descent cannot teach a recurrent
network long-span dependencies. Hochreiter identifies the
multiplicative shrinkage of the state-to-state path as the core
obstacle and proposes the remedy he would later publish with
Schmidhuber as the LSTM (1997): a dedicated, self-connected
memory cell whose state path avoids the shrinking products —
the constant error carousel — with learned gates controlling
what enters, persists in, and leaves the cell. The thesis also
contains the original gate design (input and output gates; the
forget gate came with Gers and colleagues in 2000) and
experiments on the long-delay and repeating tasks that became
standard benchmarks for gradient-flow architectures.
