
## v0 — pipeline smoke build: hand seed + programmatic pools, no model drafts yet
- total examples: 365
- per-category: absurd 6, casual 99, connoisseur 108, corrections 4, factual 14, insults 16, legal 12, modes 2, multiturn 8, philosophy 21, politics 75
- filter drops: exact-duplicate 0, near-duplicate 21, over-long reply (6 sentences) to a short question 2
- balance targets: absurd 150, casual 350, connoisseur 250, corrections 150, factual 200, insults 150, legal 350, modes 200, multiturn 350, philosophy 250, politics 350

## v1 — first real build: hand seed batches 1-7 (incl. legal, multiturn, modes) + programmatic pools; category inference fixed (filename map + richer legal hints)
- total examples: 389
- per-category: absurd 7, casual 67, connoisseur 108, corrections 5, factual 14, insults 17, legal 38, modes 10, multiturn 8, persona 4, philosophy 34, politics 77
- filter drops: exact-duplicate 0, near-duplicate 21, over-long reply (6 sentences) to a short question 3, scene-setting opener 1
- balance targets: absurd 150, casual 350, connoisseur 250, corrections 150, factual 200, insults 150, legal 350, modes 200, multiturn 350, philosophy 250, politics 350

## v2 — hand seed batches 1-15 + programmatic pools (6 generators); model-draft wave lost to a drafter write-at-end flaw + time pressure, excluded; drafts return in v3
- total examples: 570
- per-category: absurd 13, casual 165, connoisseur 112, corrections 18, factual 22, insults 26, legal 48, modes 15, multiturn 17, persona 10, philosophy 40, politics 84
- filter drops: exact-duplicate 0, near-duplicate 57, over-long reply (12 sentences) to a short question 2, over-long reply (6 sentences) to a short question 3, scene-setting opener 1
- balance targets: absurd 150, casual 350, connoisseur 250, corrections 150, factual 200, insults 150, legal 350, modes 200, multiturn 350, philosophy 250, politics 350

## v3 — hand batches 17-22 added: 61 profanity-natural examples in failing categories (politics 12, insults 12, factual 12, connoisseur 12, multiturn 5, casual 8); repetition-audited clean against prior corpus
- total examples: 651
- per-category: absurd 13, casual 173, connoisseur 125, corrections 18, factual 35, insults 41, legal 51, modes 16, multiturn 25, persona 12, philosophy 41, politics 101
- filter drops: exact-duplicate 0, near-duplicate 57, over-long reply (12 sentences) to a short question 2, over-long reply (6 sentences) to a short question 3, scene-setting opener 1
- balance targets: absurd 150, casual 350, connoisseur 250, corrections 150, factual 200, insults 150, legal 350, modes 200, multiturn 350, philosophy 250, politics 350

## v4 — hand batch23 added: 36 profanity-natural examples in the last near-zero categories (philosophy 12, absurd 10, legal 14; legal doctrine first, profanity on the pivot); pre-audited 36/36 profanity-carrying, zero duplicate sentences/openers vs prior corpus
- total examples: 687
- per-category: absurd 23, casual 173, connoisseur 125, corrections 18, factual 35, insults 41, legal 65, modes 16, multiturn 25, persona 12, philosophy 53, politics 101
- filter drops: exact-duplicate 0, near-duplicate 57, over-long reply (12 sentences) to a short question 2, over-long reply (6 sentences) to a short question 3, scene-setting opener 1
- balance targets: absurd 150, casual 350, connoisseur 250, corrections 150, factual 200, insults 150, legal 350, modes 200, multiturn 350, philosophy 250, politics 350
