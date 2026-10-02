-- CreateTable
CREATE TABLE `plan_weeks` (
    `id` VARCHAR(191) NOT NULL,
    `owner_user_id` VARCHAR(191) NOT NULL,
    `iso_year` INTEGER NOT NULL,
    `iso_week` INTEGER NOT NULL,
    `week_start` DATE NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `plan_weeks_owner_user_id_iso_year_iso_week_key`(`owner_user_id`, `iso_year`, `iso_week`),
    UNIQUE INDEX `plan_weeks_owner_user_id_week_start_key`(`owner_user_id`, `week_start`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `plan_week_slots` (
    `id` VARCHAR(191) NOT NULL,
    `week_id` VARCHAR(191) NOT NULL,
    `name` VARCHAR(40) NOT NULL,
    -- Binary collation, like the slot templates' names.
    `name_normalized` VARCHAR(40) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
    `kcal_target` INTEGER NOT NULL,
    `position` INTEGER NOT NULL,

    INDEX `plan_week_slots_week_id_position_idx`(`week_id`, `position`),
    UNIQUE INDEX `plan_week_slots_week_id_name_normalized_key`(`week_id`, `name_normalized`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `plan_entries` (
    `id` VARCHAR(191) NOT NULL,
    `week_slot_id` VARCHAR(191) NOT NULL,
    `day` INTEGER NOT NULL,
    `position` INTEGER NOT NULL,
    `recipe_id` VARCHAR(191) NULL,
    `portions` INTEGER NULL,
    `one_off_name` VARCHAR(120) NULL,
    `one_off_kcal` INTEGER NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `plan_entries_week_slot_id_day_position_idx`(`week_slot_id`, `day`, `position`),
    INDEX `plan_entries_recipe_id_idx`(`recipe_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `plan_week_slots` ADD CONSTRAINT `plan_week_slots_week_id_fkey` FOREIGN KEY (`week_id`) REFERENCES `plan_weeks`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `plan_entries` ADD CONSTRAINT `plan_entries_week_slot_id_fkey` FOREIGN KEY (`week_slot_id`) REFERENCES `plan_week_slots`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `plan_entries` ADD CONSTRAINT `plan_entries_recipe_id_fkey` FOREIGN KEY (`recipe_id`) REFERENCES `recipes`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
