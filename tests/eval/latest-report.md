# Search quality evaluation (offline replay)

Snapshot: `tests/eval/fixtures/production-snapshot-2026-12-14.json` — 497 unique listings that production (commit 27d5894) returned for 26 queries on 2026-12-14T23:29:29.645Z.
Grading: independent title/location rubric in `tests/eval/rubric.ts` (heuristic, written by Claude; not human judgments). "Ambiguous" items are excluded from precision. Rubric v2 (see its header) fixed two rubric bugs found while reviewing v1 output: bare state-like codes ("DE-Berlin", "Montreal, QC, CA") were read as U.S. states, and cross-field matches (bare "data" for analytics, data science for ML, generic "hardware" for mechanical) were counted as relevant instead of ambiguous.

- **Prod** = what production returned for the query.
- **New (same)** = the new filter/ranking applied to exactly the listings production returned.
- **Dropped good** = rubric-relevant listings production returned that the new code removes (potential regressions; listed below).
- **Pool recall** = share of rubric-relevant listings in the whole 497-listing pool that the new filter keeps for that query. Production cannot be scored the same way (its candidates came from providers, not this pool).

| Query | Prod n | Prod precision | Prod irrelevant | New n | New precision | New irrelevant | Dropped good | Pool relevant | New pool recall |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| software engineering | 113 | 62% | 28 | 52 | 100% | 0 | 1 | 58 | 86% |
| swe | 73 | 73% | 17 | 50 | 100% | 0 | 0 | 58 | 86% |
| sde | 68 | 72% | 16 | 46 | 100% | 0 | 0 | 58 | 86% |
| front-end developer | 73 | 5% | 19 | 50 | 100% | 0 | 0 | 2 | 100% |
| data analytics | 11 | 50% | 5 | 6 | 100% | 0 | 0 | 8 | 63% |
| business intelligence | 11 | 50% | 5 | 6 | 100% | 0 | 0 | 8 | 63% |
| data science | 28 | 64% | 5 | 22 | 100% | 0 | 0 | 11 | 100% |
| machine learning | 38 | 79% | 7 | 29 | 100% | 0 | 0 | 60 | 100% |
| ai | 164 | 27% | 108 | 43 | 100% | 0 | 0 | 60 | 100% |
| product management | 24 | 62% | 8 | 15 | 100% | 0 | 0 | 14 | 93% |
| apm | 21 | 72% | 5 | 15 | 100% | 0 | 0 | 14 | 93% |
| mechanical engineering | 115 | 9% | 29 | 3 | 100% | 0 | 0 | 12 | 33% |
| electrical engineering | 133 | 26% | 34 | 11 | 100% | 0 | 1 | 24 | 96% |
| finance | 43 | 59% | 14 | 28 | 100% | 0 | 0 | 27 | 96% |
| accounting | 43 | 31% | 18 | 8 | 100% | 0 | 0 | 11 | 100% |
| marketing | 44 | 54% | 13 | 31 | 100% | 0 | 0 | 17 | 100% |
| ux design | 18 | 80% | 3 | 14 | 100% | 0 | 0 | 17 | 100% |
| cybersecurity | 7 | 67% | 1 | 4 | 100% | 0 | 0 | 8 | 100% |
| product management or data science | 24 | 59% | 9 | 14 | 100% | 0 | 0 | 25 | 96% |
| sofware enginering | 0 | n/a | 0 | 0 | n/a | 0 | 0 | 58 | 86% |
| data science @ Florida | 0 | n/a | 0 | 0 | n/a | 0 | 0 | 0 | n/a |
| software engineering @ Remote | 16 | 13% | 14 | 2 | 100% | 0 | 0 | 2 | 100% |
| software engineering @ Texas | 1 | n/a | 0 | 0 | n/a | 0 | 0 | 2 | 50% |
| software engineering @ New York | 22 | 100% | 0 | 14 | 100% | 0 | 0 | 14 | 100% |
| internship | 241 | 71% | 55 | 162 | 100% | 0 | 0 | 245 | 100% |
| software engineering (worldwide) | 147 | 95% | 5 | 99 | 100% | 0 | 1 | 130 | 93% |

Across all queries production returned 578 rubric-relevant listings; the new code drops 3 of them (reviewed below).

## Per-query differences

### software engineering

Dropped (rubric says relevant):
- Performance Engineering Intern, Platform Performance and Power -  Spring 2027 — NVIDIA — US, CA, Santa Clara
Pool listings the rubric calls relevant but the filter rejects (first 12):
- Performance Engineering Intern, Platform Performance and Power -  Spring 2027 — NVIDIA — US, CA, Santa Clara
- Research Intern - AI Coding Agents — Microsoft — United States, Washington, Redmond; Redmond, WA, US
- Cloud Hardware Development Engineer Intern (Mechanical/Thermal), Annapurna Labs - 2027 — Amazon — Austin, Texas, USA
- Enterprise Platform Technical Marketing Engineer Intern - Summer 2027 — NVIDIA — US, CA, Santa Clara
- Research Intern - MSR Software-Hardware Co-design — Microsoft — United States, Washington, Redmond; Redmond, WA, US
- Product Marketing MBA Intern, AI Infrastructure — Summer 2027 — NVIDIA — US, CA, Santa Clara
- Technical Product Marketing MBA Intern, AI Infrastructure - Summer 2027 — NVIDIA — US, CA, Santa Clara
- Segment Sales Intern, NVIDIA Cloud Partner - Summer 2027 — NVIDIA — US, CA, Santa Clara

### swe

Pool listings the rubric calls relevant but the filter rejects (first 12):
- Performance Engineering Intern, Platform Performance and Power -  Spring 2027 — NVIDIA — US, CA, Santa Clara
- Research Intern - AI Coding Agents — Microsoft — United States, Washington, Redmond; Redmond, WA, US
- Cloud Hardware Development Engineer Intern (Mechanical/Thermal), Annapurna Labs - 2027 — Amazon — Austin, Texas, USA
- Enterprise Platform Technical Marketing Engineer Intern - Summer 2027 — NVIDIA — US, CA, Santa Clara
- Research Intern - MSR Software-Hardware Co-design — Microsoft — United States, Washington, Redmond; Redmond, WA, US
- Product Marketing MBA Intern, AI Infrastructure — Summer 2027 — NVIDIA — US, CA, Santa Clara
- Technical Product Marketing MBA Intern, AI Infrastructure - Summer 2027 — NVIDIA — US, CA, Santa Clara
- Segment Sales Intern, NVIDIA Cloud Partner - Summer 2027 — NVIDIA — US, CA, Santa Clara

### sde

Pool listings the rubric calls relevant but the filter rejects (first 12):
- Performance Engineering Intern, Platform Performance and Power -  Spring 2027 — NVIDIA — US, CA, Santa Clara
- Research Intern - AI Coding Agents — Microsoft — United States, Washington, Redmond; Redmond, WA, US
- Cloud Hardware Development Engineer Intern (Mechanical/Thermal), Annapurna Labs - 2027 — Amazon — Austin, Texas, USA
- Enterprise Platform Technical Marketing Engineer Intern - Summer 2027 — NVIDIA — US, CA, Santa Clara
- Research Intern - MSR Software-Hardware Co-design — Microsoft — United States, Washington, Redmond; Redmond, WA, US
- Product Marketing MBA Intern, AI Infrastructure — Summer 2027 — NVIDIA — US, CA, Santa Clara
- Technical Product Marketing MBA Intern, AI Infrastructure - Summer 2027 — NVIDIA — US, CA, Santa Clara
- Segment Sales Intern, NVIDIA Cloud Partner - Summer 2027 — NVIDIA — US, CA, Santa Clara

### data analytics

Pool listings the rubric calls relevant but the filter rejects (first 12):
- Financial Reporting Intern (Summer 2027) — Robinhood — Menlo Park, CA
- Tax Information Reporting Intern — Coinbase — Hybrid - New York, NY
- 2027 Intern - FP&A Finance & Reporting — Adobe — San Jose, California, United States of America

### business intelligence

Pool listings the rubric calls relevant but the filter rejects (first 12):
- Financial Reporting Intern (Summer 2027) — Robinhood — Menlo Park, CA
- Tax Information Reporting Intern — Coinbase — Hybrid - New York, NY
- 2027 Intern - FP&A Finance & Reporting — Adobe — San Jose, California, United States of America

### product management

Pool listings the rubric calls relevant but the filter rejects (first 12):
- Technical Product Marketing MBA Intern, AI Infrastructure - Summer 2027 — NVIDIA — US, CA, Santa Clara

### apm

Pool listings the rubric calls relevant but the filter rejects (first 12):
- Technical Product Marketing MBA Intern, AI Infrastructure - Summer 2027 — NVIDIA — US, CA, Santa Clara

### mechanical engineering

Pool listings the rubric calls relevant but the filter rejects (first 12):
- Developer Relationship Management Intern, NVIDIA DRIVE Automotive – Summer 2027 — NVIDIA — US, CA, Santa Clara
- 2027 Frontier AI & Robotics Internship (Undergraduate) - United States, Frontier AI & Robotics, Frontier AI & Robotics — Amazon — San Francisco, California, USA
- 2027 Applied Science Internship - United States, PhD Student Science Recruiting Frontier AI & Robotics, Frontier AI & Robotics — Amazon — San Francisco, California, USA
- Cost Accountant Intern, Global Operations and Manufacturing - Summer 2027 — NVIDIA — US, CA, Santa Clara
- Marketing Intern - Fauna Robotics, Summer 2027 — Amazon — New York, New York, USA
- VLSI CAD Timing Intern, Applied AI - Summer 2027 — NVIDIA — US, CA, Santa Clara
- Structural Engineering Student Intern — EAPC — USA
- NVIDIA 2027 Internships: Autonomous Vehicles and Robotics — NVIDIA — US, CA, Santa Clara

### electrical engineering

Dropped (rubric says relevant):
- Performance Engineering Intern, Platform Performance and Power -  Spring 2027 — NVIDIA — US, CA, Santa Clara
Pool listings the rubric calls relevant but the filter rejects (first 12):
- Performance Engineering Intern, Platform Performance and Power -  Spring 2027 — NVIDIA — US, CA, Santa Clara

### finance

Pool listings the rubric calls relevant but the filter rejects (first 12):
- AI and Quant DevTech Engineering Intern – Summer 2027 — NVIDIA — US, CA, Santa Clara

### product management or data science

Pool listings the rubric calls relevant but the filter rejects (first 12):
- Technical Product Marketing MBA Intern, AI Infrastructure - Summer 2027 — NVIDIA — US, CA, Santa Clara

### sofware enginering

Pool listings the rubric calls relevant but the filter rejects (first 12):
- Performance Engineering Intern, Platform Performance and Power -  Spring 2027 — NVIDIA — US, CA, Santa Clara
- Research Intern - AI Coding Agents — Microsoft — United States, Washington, Redmond; Redmond, WA, US
- Cloud Hardware Development Engineer Intern (Mechanical/Thermal), Annapurna Labs - 2027 — Amazon — Austin, Texas, USA
- Enterprise Platform Technical Marketing Engineer Intern - Summer 2027 — NVIDIA — US, CA, Santa Clara
- Research Intern - MSR Software-Hardware Co-design — Microsoft — United States, Washington, Redmond; Redmond, WA, US
- Product Marketing MBA Intern, AI Infrastructure — Summer 2027 — NVIDIA — US, CA, Santa Clara
- Technical Product Marketing MBA Intern, AI Infrastructure - Summer 2027 — NVIDIA — US, CA, Santa Clara
- Segment Sales Intern, NVIDIA Cloud Partner - Summer 2027 — NVIDIA — US, CA, Santa Clara

### software engineering @ Texas

Pool listings the rubric calls relevant but the filter rejects (first 12):
- Cloud Hardware Development Engineer Intern (Mechanical/Thermal), Annapurna Labs - 2027 — Amazon — Austin, Texas, USA

### software engineering (worldwide)

Dropped (rubric says relevant):
- Performance Engineering Intern, Platform Performance and Power -  Spring 2027 — NVIDIA — US, CA, Santa Clara
Pool listings the rubric calls relevant but the filter rejects (first 12):
- Performance Engineering Intern, Platform Performance and Power -  Spring 2027 — NVIDIA — US, CA, Santa Clara
- Research Intern - AI Coding Agents — Microsoft — United States, Washington, Redmond; Redmond, WA, US
- Cloud Hardware Development Engineer Intern (Mechanical/Thermal), Annapurna Labs - 2027 — Amazon — Austin, Texas, USA
- Data Center Engineering Operations Intern, AWS Infrastructure Operations — Amazon — Kuala Lumpur, Wilayah Persekutuan Kuala Lumpur, MYS
- Enterprise Platform Technical Marketing Engineer Intern - Summer 2027 — NVIDIA — US, CA, Santa Clara
- Research Intern - MSR Software-Hardware Co-design — Microsoft — United States, Washington, Redmond; Redmond, WA, US
- Product Marketing MBA Intern, AI Infrastructure — Summer 2027 — NVIDIA — US, CA, Santa Clara
- Technical Product Marketing MBA Intern, AI Infrastructure - Summer 2027 — NVIDIA — US, CA, Santa Clara
- Segment Sales Intern, NVIDIA Cloud Partner - Summer 2027 — NVIDIA — US, CA, Santa Clara

