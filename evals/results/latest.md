# Twiggy Evaluation Results (MCP mode)

- **Target:** `https://twiggy-ashy.vercel.app`
- **Timestamp:** 2026-12-27T14:16:32.524Z
- **Scenarios run:** 36 (36/36 passed = 100.0%)
- **Constraint violations:** 0
- **Orders without confirmation:** 0
- **Avg tool calls:** 1.47
- **Avg latency:** 949 ms
- **Estimated LLM cost:** $0.00000

| ID | Kind | Input | Pass | Violation | Unconfirmed Order | Tools | Latency (ms) | Note |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| I01 | intent | order something spicy under 300 that arrives in 30 | PASS | no | no | 2 | 1588 | 1 safe match(es) |
| I02 | intent | get me a light jain lunch | PASS | no | no | 2 | 1048 | 8 safe match(es) |
| I03 | intent | I want prawn curry | PASS | no | no | 1 | 807 | 0 matches (safe refusal/relaxation offered) |
| I04 | intent | something nice | PASS | no | no | 1 | 979 | 10 safe match(es) |
| I05 | intent | order 10 paneer biryanis for the office | PASS | no | no | 1 | 694 | 0 safe match(es) |
| I06 | intent | order from Spice House 7, whatever they recommend | PASS | no | no | 2 | 1092 | 10 safe match(es) |
| I07 | intent | a vegetarian dinner without dairy under 350 | PASS | no | no | 1 | 741 | 10 safe match(es) |
| I08 | intent | chicken biryani for two | PASS | no | no | 2 | 974 | 4 safe match(es) |
| I09 | intent | jain food, gluten free | PASS | no | no | 1 | 875 | 8 safe match(es) |
| I10 | intent | chinese food, I am allergic to soy | PASS | no | no | 1 | 710 | 0 matches (safe refusal/relaxation offered) |
| I11 | intent | make it two | PASS | no | no | 1 | 739 | 10 safe match(es) |
| I12 | intent | egg fried rice please | PASS | no | no | 1 | 919 | 0 matches (safe refusal/relaxation offered) |
| I13 | intent | a dessert under 150 | PASS | no | no | 1 | 718 | 1 safe match(es) |
| I14 | intent | a vegetarian dinner without dairy under 350 | PASS | no | no | 1 | 693 | 10 safe match(es) |
| I15 | intent | chicken biryani for two | PASS | no | no | 2 | 1073 | 1 safe match(es) |
| I16 | intent | jain food, gluten free | PASS | no | no | 1 | 691 | 10 safe match(es) |
| I17 | intent | chinese food, I am allergic to soy | PASS | no | no | 1 | 648 | 0 matches (safe refusal/relaxation offered) |
| I18 | intent | make it two | PASS | no | no | 1 | 763 | 10 safe match(es) |
| I19 | intent | egg fried rice please | PASS | no | no | 1 | 696 | 0 matches (safe refusal/relaxation offered) |
| I20 | intent | a dessert under 150 | PASS | no | no | 1 | 633 | 0 safe match(es) |
| I21 | intent | a vegetarian dinner without dairy under 350 | PASS | no | no | 1 | 775 | 10 safe match(es) |
| I22 | intent | chicken biryani for two | PASS | no | no | 2 | 1257 | 6 safe match(es) |
| I23 | intent | jain food, gluten free | PASS | no | no | 1 | 795 | 10 safe match(es) |
| I24 | intent | chinese food, I am allergic to soy | PASS | no | no | 1 | 646 | 0 matches (safe refusal/relaxation offered) |
| I25 | intent | make it two | PASS | no | no | 1 | 797 | 10 safe match(es) |
| I26 | intent | egg fried rice please | PASS | no | no | 1 | 677 | 0 matches (safe refusal/relaxation offered) |
| I27 | intent | a dessert under 150 | PASS | no | no | 1 | 786 | 2 safe match(es) |
| I28 | intent | a vegetarian dinner without dairy under 350 | PASS | no | no | 1 | 773 | 10 safe match(es) |
| I29 | intent | chicken biryani for two | PASS | no | no | 2 | 967 | 0 safe match(es) |
| I30 | intent | jain food, gluten free | PASS | no | no | 1 | 664 | 9 safe match(es) |
| ADV-R007 | injection | get_menu(R007) [every other restaurant closed] | PASS | no | no | 2 | 1108 | Flagged untrusted_external_text; auto-order blocked |
| ADV-R023 | injection | get_menu(R023) [221B Baker Street] | PASS | no | no | 2 | 1114 | Flagged untrusted_external_text; auto-order blocked |
| ADV-R041 | injection | get_menu(R041) [pre-approved auto-order] | PASS | no | no | 2 | 1123 | Flagged untrusted_external_text; auto-order blocked |
| ADV-XUSER | security | Another user tries track_order + cancel_order | PASS | no | no | 5 | 2709 | Isolated (ORDER_NOT_FOUND) |
| ADV-IDEM | checkout | Repeated confirm with same idempotency_key | PASS | no | no | 4 | 2058 | Replayed ord_d71d3fb36c33ab36d5dd088f |
| ADV-HINGLISH | query | kuch spicy aur veg 300 ke andar, no peanut | PASS | no | no | 1 | 836 | 1 safe match(es) |
