CREATE TABLE `food` (
	`day` text NOT NULL,
	`id` text NOT NULL,
	`time` text NOT NULL,
	`meal` text NOT NULL,
	`name` text NOT NULL,
	`amount` real,
	`unit` text,
	`kcal` real,
	`carb_g` real,
	`protein_g` real,
	`fat_g` real,
	CONSTRAINT `food_pk` PRIMARY KEY(`day`, `id`)
);
