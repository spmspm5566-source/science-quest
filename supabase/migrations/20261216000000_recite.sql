-- L0 背誦（2026-12-16 老師決定）：學習單填充，每一格一題（form＝cloze）；上單元前先背，再考 20 或 25 格。
alter table unit_stages drop constraint if exists unit_stages_stage_check;
alter table unit_stages add constraint unit_stages_stage_check check (stage in ('L0', 'L1', 'L2', 'L3', 'L4', 'L5', 'R1', 'R2', 'R3'));
alter table questions drop constraint if exists questions_stage_check;
alter table questions add constraint questions_stage_check check (stage in ('L0', 'L1', 'L2', 'L3', 'L4', 'L5', 'R1', 'R2', 'R3'));
alter table questions drop constraint if exists questions_form_check;
alter table questions add constraint questions_form_check check (form in ('single', 'numeric', 'word_bank', 'short', 'cloze'));
