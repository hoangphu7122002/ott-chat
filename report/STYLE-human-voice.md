# AI-writing tells: checklist for an English technical internship report

Purpose: avoid text patterns that readers and detectors associate with LLM output. Written for a Vietnamese master's student (non-native English writer).

Legend for thresholds:
- **[sourced]** number comes from a cited source.
- **[heuristic]** my own rule of thumb, not from a source. Use as a flag for manual review, not a pass/fail.
- **[unverified]** claim I could not confirm from a fetched source.

Key framing (sourced, Wikipedia): signs are indicators, not proof. Human writing shows the same patterns, because LLMs learned from human writing. Signal comes from clusters, not single hits. Fixing surface signs does not fix deeper problems (vague content, unverifiable claims).

---

## 1. Criteria table

| # | Criterion | Why it signals AI | Mechanical detection | Replacement tactic |
|---|---|---|---|---|
| 1 | Em dash overuse | Pangram: 17 per 10,000 words in AI text vs 2 in human (10x) [sourced]. Varies by model: Gemini 3 Pro below human baseline; OpenAI ~9x, Anthropic ~7x [sourced, Pangram]. Economist-via-BizNews says only Claude still overuses it [secondary]. | `grep -o '—' file.tex \| wc -l`; also `---` in LaTeX. Compare to words/10,000. Human baseline per Pangram: ~2-5 per 10k words [sourced]. Flag above ~5 per 10k [heuristic]. | Use comma, full stop, or parentheses. Aim for near zero. |
| 2 | Semicolon / colon-heavy sentences, colon in every heading ("X: Y") | Not directly sourced as a tell. Wikipedia lists title-case headings and formulaic headings as signs [heading only; body not read]. | `grep -nE '^\\(sub)*section\{[^}]*:'`; `grep -c ';'`. Threshold: none sourced. Flag headings with colons beyond a few [heuristic]. | Short noun-phrase headings. Split a semicolon sentence into two sentences. Normal in academic prose, so only watch for density. |
| 3 | Curly quotes / unusual Unicode (arrows, box drawing, ≈, ✅) | Pangram: unusual Unicode 3x; box-drawing 940x, "≈" 241x [sourced]. Curly quotes are listed on the Wikipedia page [heading only, details not read]. | `grep -nP '[^\x00-\x7F]' file.tex` then inspect. In LaTeX use `` ` ` '' and `--`; paste from chat adds Unicode. | Type quotes in LaTeX style. Strip non-ASCII not needed for names (e.g. Vietnamese diacritics are fine). |
| 4 | "AI vocabulary" cluster (see blacklist) | Kobak et al.: after 2022, style words like "delves" (ratio 28), "underscores" (13.8), "showcasing" (10.7) jumped in PubMed abstracts; 66% of 379 excess style words were verbs, 14% adjectives [sourced]. Pangram: "delve into" 45x, "In today's fast-paced world" 35x [sourced]. Wikipedia: one or two words are coincidence; clusters matter [sourced]. | `grep -niE -f blacklist.txt file.tex` (build file from section 2). Count hits per 1,000 words. No sourced threshold. Flag >3 hits per page or any 2+ in one paragraph [heuristic]. | Use plain verb: "show", "use", "need", "affect". Name the concrete thing. |
| 5 | Copula avoidance ("serves as", "stands as", "boasts", "features") | Wikipedia: models replace "is/are" with these [sourced]. | `grep -niE '\b(serves|stands|acts) as\b\|boasts\|marks a'` | Write "is". |
| 6 | Trailing "-ing" significance clauses ("..., highlighting the importance of", "..., ensuring that", "..., contributing to") | Wikipedia "superficial analyses": "highlighting/underscoring/emphasizing/ensuring/contributing to", usually at sentence end [sourced]. | `grep -nE ', (highlighting\|underscoring\|emphasizing\|ensuring\|contributing to\|showcasing\|demonstrating)'` | Delete the clause or replace with a measured fact ("latency fell from 420 ms to 180 ms"). |
| 7 | Negative parallelism: "not only X but also Y", "It is not X, it is Y", "not just X but Y" | Wikipedia lists it [sourced]. Pangram: 3x, but absolute rate low (1 vs 3 per 10k), so weak signal [sourced]. | `grep -niE 'not only\|not just\|is not .{1,40}, (it\|but)\|rather than'` Threshold: more than 1-2 in the whole report [heuristic]. | State Y directly. Keep a contrast only when a reader really believes X. |
| 8 | Rule of three / triads ("scalable, reliable, and efficient") | Pangram: 19 vs 5 per 10k (4x) [sourced]. Also an old human habit [sourced caveat]. | Regex for `\w+, \w+,? and \w+` is noisy: `grep -nE '\b\w+, \w+,? and \w+\b'`. Review hits. Threshold: heuristic only; flag when several consecutive paragraphs contain one. | Give two items, or four, or one. Use only items you can justify with data. |
| 9 | Uniform bullet lists | Pangram: bullet lists 28 vs 3 per 10k (9x) [sourced]. | `grep -c '\\item'`; ratio of `\item` lines to paragraphs. Threshold: heuristic; flag lists where all items have same length/structure. | Write prose for reasoning; use lists only for true enumerations (requirements, config options). |
| 10 | Bold lead-ins / inline-header lists ("**Performance:** ...") and markdown artefacts | Pangram: markdown 90 vs 8 per 10k (12x), bold 43x [sourced]. Wikipedia lists boldface, inline-header lists, stray asterisks/hashes [sourced]. | `grep -nE '\*\*\|\\textbf\{[^}]*:\}\|^#'` | Remove bold from body text. Topic sentence carries the lead-in. |
| 11 | Tidy summary at end of every paragraph; "In conclusion", "Overall,", "In summary" | Wikipedia: outline-style conclusions, "Despite its... challenges..." formula [sourced]. Section summaries listed as historical indicator [sourced]. | `grep -niE 'in conclusion\|in summary\|overall,\|to summarize\|to sum up'`; check whether last sentence of each paragraph restates the first. | End on the last fact, or a consequence for next step. Do not restate. One real conclusion section only. |
| 12 | Formulaic "Challenges and Future Outlook" sections | Wikipedia [sourced]. | Heading grep: `grep -niE 'challenges\|future (work\|outlook)\|legacy'` | Replace with "Limitations" stating concrete failures, and "Future work" with 2-3 specific next experiments. |
| 13 | Undue emphasis on significance ("pivotal role", "key turning point", "testament to", "stands as") | Wikipedia [sourced]. | `grep -niE 'pivotal\|crucial\|vital\|testament\|turning point\|plays a (key\|critical\|significant) role'` | Say what the thing did: "reduced build time by 30%". |
| 14 | Over-signposting ("This section will explore...", "As discussed above", "It is important to note that") | Not directly sourced beyond general filler/hedge discussion [partially unverified]. | `grep -niE 'it is (important\|worth) (to note\|noting)\|this (section\|chapter) (will\|aims)\|as (mentioned\|discussed) (above\|earlier)'` Threshold: heuristic; one roadmap paragraph in the introduction is normal, per-section ones are not. | One roadmap paragraph in intro. Delete "It is important to note that". |
| 15 | Hedging disclaimers / filler | Wikipedia: hedging disclaimers about source availability among most common current signs [sourced]. | `grep -niE 'may potentially\|could possibly\|to some extent\|it should be noted\|generally speaking'` | Commit to the claim, or state exact uncertainty ("n = 12, so not significant"). |
| 16 | Low burstiness: uniform sentence length | GPTZero: humans vary sentence construction; models give low burstiness [sourced, but GPTZero says it no longer uses this metric as detector input, since autumn 2023]. | Compute sentence-length SD: split on `. `, count words. Standard deviation vs mean; no sourced threshold. Heuristic: SD below ~5 words, or no sentence shorter than 8 or longer than 30 words in a page. | Mix short (4-8 words) and long sentences deliberately. Keep one-line statements for key results. |
| 17 | Repeated sentence openers ("This", "Additionally", "Furthermore", "Moreover", "Overall") | "additionally" is a named excess word in Kobak et al. [sourced]. Repeated-opener rate is not sourced as a metric [heuristic]. | Extract first word of each sentence, count frequency: `grep -oE '(^\|\. )[A-Z][a-z]+' file.txt \| sort \| uniq -c \| sort -rn \| head`. Flag any opener above ~15% of sentences [heuristic]. | Start with subject, number, or condition ("With 8 workers, ..."). Drop connectors; order of sentences implies the link. |
| 18 | Generic claims, no specifics | Wikipedia: vague attributions ("Experts argue", "Industry reports", "Observers have cited") and overgeneralization [sourced]. Warns about "several sources" when only 1-2 cited [sourced]. | Manual: every paragraph should contain at least one number, name, version, file, or date [heuristic]. `grep -niE 'studies show\|research (shows\|has shown)\|experts\|many (researchers\|companies)\|it is widely'` | Cite one named source or give own measurement. |
| 19 | Fake / mismatched citations | Library guidance: AI references look correctly formatted, use real authors and plausible dates, but item may not exist or not support the claim [sourced: Stellenbosch, Royal Roads, ASU, Editage]. Wikipedia: DOIs leading to unrelated articles, invalid DOI/ISBN, book cites without page numbers, utm_source links [sourced]. | Resolve every DOI (`curl -sIL https://doi.org/<doi>`, expect 200 and check title). Check BibTeX for entries lacking DOI/URL/pages. `grep -n 'utm_source\|oaicite\|contentReference' *.tex *.bib` | Cite only sources you opened and read. Add page numbers. Check that cited source states the claim. |
| 20 | Symmetric paragraphs / same skeleton everywhere (claim, 3 supports, summary) | Wikipedia: rigid formula is the sign [sourced]. Symmetry as metric: [unverified]. | Manual: compare paragraph lengths and structure. Heuristic: if paragraphs are all within ±20% of the same word count, flag. | Let paragraphs be as long as the point needs. Some are two sentences. |
| 21 | Promotional / travel-brochure tone ("vibrant", "rich", "groundbreaking", "diverse array", "nestled") | Wikipedia [sourced]. | Blacklist grep. | Neutral technical register. |
| 22 | Chat residue ("Certainly! Here's", "As an AI", "I hope this helps", "Let me know") | Pangram: "Certainly! Here's" 70x [sourced]. Wikipedia: collaborative chat phrasing [heading only]. | `grep -niE 'certainly!\|as an ai\|hope this helps\|let me know\|here.s a'` | Delete. |
| 23 | Perfect grammar, no personal voice | Intuition, not sourced as a metric [unverified]. Caveat: non-native writers may sound less polished, and polished text can be wrongly flagged (see section 5). | Manual read-aloud. | Add decisions, reasons, problems you hit, and your own judgement ("we dropped X because it ran out of memory"). |

Note on sourcing: the Wikipedia page was read only in its first ~100k of ~254k characters. Sections on title case, curly quotes, tables, and em dashes had headings only in what I saw, so those rows rely on Pangram or are marked.

---

## 2. Word / phrase blacklist

Treat as review triggers, not a ban. Cluster matters.

Sourced in Kobak et al. (Science Advances 2025, PubMed excess words): delves/delve, underscores/underscore, showcasing/showcase, enhancing, exhibited, potential, crucial, comprehensive, intricate, notably, particularly, additionally, findings (as filler), insights, across, within.

Sourced in Wikipedia "Signs of AI writing": delve, crucial, pivotal, vital, tapestry, testament, underscore, showcase, intricate, enduring, valuable (insights), vibrant, rich, profound, nestled, in the heart of, groundbreaking, renowned, diverse array, boasts, stands as / serves as, key turning point, indelible mark, setting the stage for, align with, resonate with, highlighting, emphasizing, ensuring, contributing to, "plays a crucial role", "in connection with".

Sourced in Pangram: "delve into", "In today's fast-paced world", "navigate the tapestry of", "Certainly! Here's".

Sourced in Grammarly / GPTZero blogs (vendor, lower rigor): "at its core", "importance" and "crucial" in trigrams. Feedbagel / Medium list "robust", "seamless" (blog-level, unverified as quantitative).

Terms from the user's brief that I did NOT confirm in a fetched primary source: landscape, leverage, foster, robust, seamless (only blog-level mention for robust/seamless). Keep them on the list as plausible but unverified.

Phrase patterns:
- "It is important to note that", "It is worth noting that"
- "plays a crucial/pivotal role in"
- "In today's rapidly evolving ..."
- "In the realm of", "in the landscape of"
- "Furthermore," / "Moreover," / "Additionally," at sentence start
- "not only ... but also"
- "In conclusion," / "Overall,"
- "a testament to", "paves the way for"
- "Despite these challenges, ..."

Caveat from Economist-via-BizNews [secondary]: models no longer overuse "delve"; they now lean on long polysyllabic words, scientific jargon, nominalisations. So also watch noun-heavy phrasing ("the utilisation of ... for the facilitation of ..."). Word lists shift per model and over time (Wikipedia: Grok uses different words).

Technical-report note: some blacklist words are legitimate in technical text ("robust" in robust statistics, "comprehensive" in test coverage, "underscore" the character). Literal uses do not count [sourced, Wikipedia].

Starter regex (ripgrep):

```
rg -niw 'delv(e|es|ing)|tapestry|testament|pivotal|crucial|vital|underscor(e|es|ing)|showcas(e|es|ing)|intricate|seamless(ly)?|robust|comprehensive|foster(s|ing)?|leverag(e|es|ing)|landscape|realm|notably|additionally|furthermore|moreover|boasts?|vibrant|groundbreaking|enhanc(e|es|ing)' *.tex
```

---

## 3. Human-like positives for a technical report

- Specific numbers with units and sample size: "p95 latency 180 ms over 10,000 requests", not "significant improvement".
- Concrete examples: a real log line, config, failing input, file name, version number, commit.
- Named decisions with reasons and rejected alternatives: "We chose MongoDB over SQLite because ...".
- First-person plural ("we") for team work, first-person singular ("I") for own contribution, as the school and supervisor allow. Check the department style guide.
- Varied sentence length. Short sentence after a long technical one. State the key result in few words.
- Direct claims: "The cache failed under concurrent writes." No "it can be argued that".
- Honest limitations stated plainly: what did not work, what was not measured, what you do not know. Give cause where known.
- Real friction: bugs, dead ends, time lost, what you would change. Dated events ("in week 6 the migration failed").
- Citations you actually opened, with page numbers; direct quote or paraphrase that matches the source.
- Domain terms used consistently; no elegant variation (synonym cycling).
- Paragraphs that end when the point ends.
- Keep your own imperfections moderate: natural phrasing from a non-native writer is fine and often reads as more human. Do not insert deliberate errors.

Process tips (heuristic): write from your notes and data first; use a grammar tool or LLM only for line-level fixes on your own sentences; keep drafts and version history as evidence of authorship; check your school's policy on AI assistance and disclose if required.

---

## 4. What detectors and linguistic studies measure

- **Perplexity**: how predictable text is to a language model. Low perplexity suggests machine text. GPTZero describes it as how likely an AI would choose the same words [sourced].
- **Burstiness**: variation across the document. GPTZero: humans vary construction and diction, models use one rule for next-word choice, so low burstiness [sourced]. No set threshold exists [sourced]. GPTZero's support page states it stopped using perplexity and burstiness for detection in autumn 2023, moving to a deep-learning classifier; they are explanatory only [sourced, search snippet of support page; I did not fetch the page itself].
- **Learned classifiers**: Pangram states its detector is a deep-learning model and that the listed tells are not inputs [sourced]. So avoiding tells does not guarantee a pass, and having tells does not guarantee a flag.
- **Word-frequency shift (population level)**: Kobak et al. compare each word's yearly document frequency with a counterfactual extrapolated from 2021-2022. Excess frequency gap delta = p - q, ratio r = p / q; "excess word" if delta > 0.01 or log10 r > (log10 2 / 4) * log10 p [sourced, arXiv v5]. They estimate at least 13.5% of 2024 PubMed abstracts were LLM-processed [sourced]. This is a population estimate, not a per-text detector.
- **n-gram / phrase frequency**: Pangram's per-10,000-word multipliers (human vs AI), from their own corpus, not independently verified [sourced caveat].
- **Human readers**: Wikipedia cites studies where human detection is no better than chance, or ~57% (AI text) and 64% (human text) recognition [sourced via Wikipedia; underlying studies not fetched].

### Caveats: false positives
- Liang et al. (Stanford, Patterns 2023): seven detectors flagged TOEFL essays by non-native writers with 61.22% average false-positive rate; 18 of 91 essays flagged by all seven, 89 of 91 by at least one; US 8th-grade native essays near perfect. Flagged essays had lower perplexity. Authors' explanation: limited vocabulary and grammar range makes text more predictable [sourced]. A survey (arXiv 2310.15264) describes this as hypothesis, not proven cause [sourced].
- Implication for this report: a Vietnamese master's student writing simple, correct, uniform English is at elevated risk of false flag. Variation in vocabulary and sentence structure, plus concrete specifics, reduces risk. Enriching vocabulary reduced bias in the study [sourced], but do not turn this into thesaurus-padding, which reads as AI too.
- Wikipedia: do not rely solely on detectors; non-trivial error rates [sourced].
- Sign lists age: Pangram vs Economist disagree on em dashes by model; newer models are subtler [sourced, mixed]. Human writing is also drifting toward LLM style [Wikipedia, sourced].

---

## 5. Sources

| Source | URL | Supports |
|---|---|---|
| Wikipedia: Signs of AI writing (WikiProject AI Cleanup) | https://en.wikipedia.org/wiki/Wikipedia:Signs_of_AI_writing | Tells: significance inflation, superficial -ing analyses, copula avoidance, negative parallelism, vague attribution, formulaic conclusions, citation errors, word cluster; caveats (not proof, detectors unreliable, human detection poor). Read first ~40% only. |
| Pangram: 9 Signs of AI Writing, Backed by Data | https://www.pangram.com/signs-of-ai-writing | Per-10,000-word human vs AI multipliers: markdown, phrases, em dash, bullets, triads, "not just X but Y", Unicode, headers, emoji. Vendor data, self-reported. |
| Kobak, González-Márquez, Horvát, Lause, "Delving into LLM-assisted writing in biomedical publications through excess vocabulary", Science Advances 11(27), 2025 | https://arxiv.org/abs/2406.07016 (HTML: https://arxiv.org/html/2406.07016v5) | Excess-vocabulary method, named words, 13.5% lower bound, 66% verbs / 14% adjectives. Primary. |
| Kobak et al. follow-up, "Most biomedical publications show signs of LLM-assisted writing" | https://arxiv.org/pdf/2608.10715 | Extension of method to PubMed Central. Only opening seen; findings not verified. |
| Liang, Yuksekgonul, Mao, Wu, Zou, "GPT detectors are biased against non-native English writers", Patterns 2023 | https://arxiv.org/abs/2304.02819 | 61.22% mean false-positive rate on TOEFL essays; low perplexity explanation; vocabulary enrichment reduces bias. Primary (read via search summary, not full text). |
| Survey: Towards Possibilities & Impossibilities of AI-generated Text Detection | https://arxiv.org/pdf/2310.15264 | Framing of the non-native low-perplexity explanation as hypothesis. Search snippet only. |
| GPTZero support: How do I interpret burstiness or perplexity? | https://support.gptzero.me/hc/en-us/articles/15130070230551-How-do-I-interpret-burstiness-or-perplexity | Definitions of perplexity/burstiness, no threshold, no longer detector inputs. Search snippet only. |
| GPTZero: Perplexity and burstiness, what is it | https://gptzero.me/news/perplexity-and-burstiness-what-is-it/ | Vendor explainer. Not fetched. |
| GPTZero: How to avoid common AI-generated phrases | https://gptzero.me/news/how-to-avoid-common-ai-generated-phrases-in-your-writing/ | "crucial", "importance" trigram claim. Vendor blog, snippet only. |
| BizNews summary of Economist study of ~56,000 sentences | https://biznews.com/tech/spot-ai-written-text | Models no longer overuse "delve"; nominalisation and polysyllabic jargon; only Claude overuses em dash. Secondary; original not checked. |
| Grammarly: common AI words | https://www.grammarly.com/blog/ai/common-ai-words/ | "delve into", "at its core". Vendor blog, snippet only. |
| TechCrunch: best guide to spotting AI writing comes from Wikipedia | https://techcrunch.com/2025/11/20/the-best-guide-to-spotting-ai-writing-comes-from-wikipedia/ | Secondary coverage of the Wikipedia page. Snippet only. |
| Royal Roads University research support: checking AI citations | https://libanswers.royalroads.ca/faq/213154 | Fake citation signs: not findable, volume/issue/page mismatch, broken DOI, real authors. Snippet only. |
| Arizona State University: AI-generated citation guidance | https://tlc25-asufactory2.acquia.asu.edu/teaching/toolkits/ai-generated-citation-guidance | Nonexistent citations as possible AI indicator; check in library DBs. Snippet only. |
| Stellenbosch University: responsible use of GenAI, referencing | https://files.su.ac.za/public/division-research-development/documents/2026-05/responsible-use-generative-ai-referencing-practices.pdf | AI references are well formatted with real authors; verify all. Snippet only. |
| Editage: How to check for hallucinations in AI text | https://www.editage.com/blog/how-to-check-for-hallucinations-in-ai-text-examples-and-checklist-for-researchers-and-students/ | Fabricated = nonexistent or not supporting the claim. Snippet only. |

Not verified at all (no source found or opened): any numeric threshold for semicolons, colons, sentence-length SD, opener frequency, paragraph symmetry; "perfect grammar / no personal voice" as a quantified signal; the status of "landscape", "leverage", "foster" as sourced excess words.
