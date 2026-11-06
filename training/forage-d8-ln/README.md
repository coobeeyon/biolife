# forage-d8-ln

As forage-d8-gain10 (same body, episodes, lambda 40, sigma0 0.2, start seed
1, 1 world seed per sample, 20 workers), but the brain has layer norm
(pre-LN block plus a final norm, brain.ts; 905 weights) and sense gain 1.
The starting mean has the same layer weights as that run's, with the norms
at gain 1, bias 0. 110 min, 3,290 iterations, sigma 0.2 -> 0.12. Held-out
mean ~4,700 by iteration 500 (the gain-10 run: ~160), then a slow rise to
~5,400-5,700. Final (40 fresh seeds): 5,718 +- 358 eaten, 35/40 survive;
the bundled gain-10 brain (forage-d8-gain10-cont3, ~4.4 h of training in
all) ate 1,982 +- 353 more. It was shown on the forage page as "Layer-norm
brain, trained from scratch" until its continuation (forage-d8-ln-cont,
-cont2) replaced it. See training/README.md, "Forage brain training runs".
