-- CreateTable
CREATE TABLE `meal_slot_templates` (
    `id` VARCHAR(191) NOT NULL,
    `owner_user_id` VARCHAR(191) NOT NULL,
    `name` VARCHAR(40) NOT NULL,
    -- Binary collation: uniqueness must tell "Snäck" from "Snack" (the table
    -- default utf8mb4_unicode_ci is accent-insensitive).
    `name_normalized` VARCHAR(40) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
    `kcal_target` INTEGER NOT NULL,
    `position` INTEGER NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    INDEX `meal_slot_templates_owner_user_id_position_idx`(`owner_user_id`, `position`),
    UNIQUE INDEX `meal_slot_templates_owner_user_id_name_normalized_key`(`owner_user_id`, `name_normalized`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
