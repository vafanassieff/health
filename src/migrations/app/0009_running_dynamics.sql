ALTER TABLE `activities` ADD `avg_ground_contact_ms` real;
--> statement-breakpoint
ALTER TABLE `activities` ADD `avg_vertical_oscillation_cm` real;
--> statement-breakpoint
ALTER TABLE `activities` ADD `avg_vertical_ratio_pct` real;
--> statement-breakpoint
ALTER TABLE `activities` ADD `avg_step_length_m` real;
--> statement-breakpoint
ALTER TABLE `laps` ADD `avg_ground_contact_ms` real;
--> statement-breakpoint
ALTER TABLE `laps` ADD `avg_vertical_oscillation_cm` real;
--> statement-breakpoint
ALTER TABLE `laps` ADD `avg_vertical_ratio_pct` real;
--> statement-breakpoint
ALTER TABLE `laps` ADD `avg_step_length_m` real;
--> statement-breakpoint
ALTER TABLE `samples` ADD `ground_contact_ms` real;
--> statement-breakpoint
ALTER TABLE `samples` ADD `vertical_oscillation_cm` real;
--> statement-breakpoint
ALTER TABLE `samples` ADD `vertical_ratio_pct` real;
--> statement-breakpoint
ALTER TABLE `samples` ADD `step_length_m` real;
--> statement-breakpoint
DROP VIEW `activity_summary`;
--> statement-breakpoint
CREATE VIEW `activity_summary` AS
  SELECT id, day, start_local, sport, name,
    round(distance_m / 1000, 2) AS distance_km,
    round(moving_s / 60, 1) AS moving_min,
    round(elapsed_s / 60, 1) AS elapsed_min,
    CASE WHEN avg_speed > 0 AND (sport LIKE '%running%' OR sport IN ('walking', 'hiking'))
      THEN printf('%d:%02d', CAST(round(1000 / avg_speed) AS INTEGER) / 60,
        CAST(round(1000 / avg_speed) AS INTEGER) % 60) END AS pace_min_km,
    round(avg_speed * 3.6, 1) AS speed_kmh,
    avg_hr, max_hr, round(ascent_m) AS ascent_m, round(avg_cadence) AS cadence,
    round(avg_ground_contact_ms) AS ground_contact_ms,
    round(avg_vertical_oscillation_cm, 1) AS vertical_oscillation_cm,
    round(avg_vertical_ratio_pct, 1) AS vertical_ratio_pct,
    round(avg_step_length_m, 2) AS step_length_m,
    avg_power, round(training_load) AS training_load, aerobic_te, anaerobic_te, te_label,
    round(hr_z1_s / 60, 1) AS z1_min, round(hr_z2_s / 60, 1) AS z2_min,
    round(hr_z3_s / 60, 1) AS z3_min, round(hr_z4_s / 60, 1) AS z4_min,
    round(hr_z5_s / 60, 1) AS z5_min,
    rpe, workout_name, gear
  FROM activities;
--> statement-breakpoint
-- The FIT files are forgotten: the next ingest reads them again and fills the new columns
DELETE FROM `raw_files` WHERE `path` LIKE 'fit/%';
