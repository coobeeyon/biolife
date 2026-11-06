# forage-d8-ln-cont2

forage-d8-ln-cont's final mean trained 65 min more: sigma0 0.05 (sampling
seed 3), 2 world seeds per sample, lambda 40, 12 workers. 524 iterations,
sigma 0.05 -> 0.036. Held-out mean ~7,750 after 10 iterations, then flat at
7,730-7,860. The layer-norm lineage has now had ~4.6 h of training in all.
Final (40 fresh seeds): 7,885 +- 93 eaten, 40/40 survive, 38.2% of ticks
turning right and 41.6% left; 185 +- 107 more than the gain-10 brain
(forage-d8-gain10-cont3, more on 22/40 seeds), 505 +- 124 less than the
script. Bundled as the forage page's trained brain
(src/forage/trained-brain.json). See training/README.md, "Layer norm
continued".
