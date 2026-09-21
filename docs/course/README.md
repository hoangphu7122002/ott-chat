# Course knowledge base — Software Architecture (MH_CO5185, HK1 2026–2027)

**Lecturer:** Phat T. Tran-Truong (phatttt@hcmut.edu.vn) · HCMUT/VNU
**Source:** [`slide/`](./slide/) — `Chapter{1,2,3,4}_*.pdf`, extracted 2026-09-21
**Grading:** group project 40% · seminar bonus · **final exam 60%**

---

## ⚠️ The single most important finding

**This course is not about cloud architecture.** Its two source books are:

- **[4] Richards & Ford, _Fundamentals of Software Architecture_ (2020)** — the primary source
- **[1] Robert C. Martin, _Clean Architecture_ (2017)**

Slide 8 of Chapter 1 says so explicitly: *"Slides in this course are adapted mainly from
Richards et al. 2020 and Martin 2017."*

Consequence for the report: terms like *CQRS*, *Dead Letter Queue*, *Pub/Sub*,
*API Gateway pattern* are **not** the vocabulary being graded. They belong in the report,
but they are not what earns requirement 6. What earns it is:

| Graded vocabulary | Chapter |
|---|---|
| Architecture **characteristics** ("-ilities"), **decisions**, **design principles** | 1 |
| **Trade-off analysis** — "everything is a trade-off", "WHY over HOW" | 1, 3 |
| **SOLID** — all five, at class *and* architectural level | 2 |
| **Cohesion, coupling, connascence** — with **numeric metrics** | 3 |
| **8 fallacies of distributed computing** | 4 |
| **Architecture styles** and their characteristic ratings | 4 |
| Technical vs **domain partitioning** | 4 |
| Anti-patterns: **Big Ball of Mud**, **architecture sinkhole** | 4 |

---

## Files

| File | Contents |
|---|---|
| [`ch1-foundations.md`](./ch1-foundations.md) | What architecture *is*, four dimensions, the two Laws, separation of concerns |
| [`ch2-solid.md`](./ch2-solid.md) | The five principles, each at class level and architectural level |
| [`ch3-modularity-metrics.md`](./ch3-modularity-metrics.md) | Cohesion, coupling, connascence — **with the formulas the exam can ask for** |
| [`ch4-architecture-styles.md`](./ch4-architecture-styles.md) | Monolithic vs distributed, 8 fallacies, layered · pipeline · microkernel |
| [`MAPPING.md`](./MAPPING.md) | **Course concept → where it lives in ott-chat → what to write.** The report outline lives here |

---

## Scope

Chapters 1–4 are what this project is written against, and that is deliberate: they contain
everything the report is graded on — SOLID, the modularity metrics, the fallacies of
distributed computing, and the style vocabulary.

Richards & Ford continues with service-based, event-driven and microservices styles, which
would describe our architecture more directly. They are **not needed here**: chapters 1–4
supply the *principles* the report must argue from, and Ch4 §4.1–4.2 already gives the
distributed-versus-monolithic framing our design sits in.

Three exercises the lecturer set (Chapter 4 slide 18) are a direct hit on this project and
should be answered in the report: **distributed logging · distributed transactions ·
contract maintenance and versioning**. See [`MAPPING.md`](./MAPPING.md) §4.
