-- CreateTable
CREATE TABLE `ingredients` (
    `id` VARCHAR(191) NOT NULL,
    `owner_user_id` VARCHAR(191) NULL,
    `default_unit` VARCHAR(8) NULL,
    `source` VARCHAR(16) NULL,
    `source_code` VARCHAR(16) NULL,
    `source_version` VARCHAR(16) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    INDEX `ingredients_owner_user_id_idx`(`owner_user_id`),
    UNIQUE INDEX `ingredients_source_source_code_key`(`source`, `source_code`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `ingredient_names` (
    `id` VARCHAR(191) NOT NULL,
    `ingredient_id` VARCHAR(191) NOT NULL,
    `scope_key` VARCHAR(36) NOT NULL,
    `locale` VARCHAR(8) NOT NULL,
    `name` VARCHAR(120) NOT NULL,
    -- Binary collation: uniqueness must tell "Möhre" from "Mohre" (the table default
    -- utf8mb4_unicode_ci is accent-insensitive). Prisma has no per-column collation.
    `name_normalized` VARCHAR(120) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,

    INDEX `ingredient_names_scope_key_name_idx`(`scope_key`, `name`),
    UNIQUE INDEX `ingredient_names_ingredient_id_locale_key`(`ingredient_id`, `locale`),
    UNIQUE INDEX `ingredient_names_scope_key_locale_name_normalized_key`(`scope_key`, `locale`, `name_normalized`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `ingredient_names` ADD CONSTRAINT `ingredient_names_ingredient_id_fkey` FOREIGN KEY (`ingredient_id`) REFERENCES `ingredients`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

