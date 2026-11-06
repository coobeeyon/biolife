# forage-d8-ln-cont

forage-d8-ln's final mean (layer norm, sense gain 1) trained 100 min more:
sigma0 0.08 (CMA-ES restarted, sampling seed 2), 2 world seeds per sample,
lambda 40, 12 workers. 819 iterations, sigma 0.08 -> 0.055. Held-out mean
~5,800 for the first ~300 iterations (~45 min), then a rise to ~7,600; all
20 held-out seeds survived from iteration ~600. Final (40 fresh seeds):
7,451 +- 101 eaten, 40/40 survive, 37.5% of ticks turning right and 36.0%
left; the bundled gain-10 brain (forage-d8-gain10-cont3) ate 249 +- 99
more. Continued in forage-d8-ln-cont2. See training/README.md, "Layer norm
continued".
