-- CreateTable
CREATE TABLE `shopping_lists` (
    `id` VARCHAR(191) NOT NULL,
    `owner_user_id` VARCHAR(191) NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `shopping_lists_owner_user_id_key`(`owner_user_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `shopping_lines` (
    `id` VARCHAR(191) NOT NULL,
    `list_id` VARCHAR(191) NOT NULL,
    `ingredient_id` VARCHAR(191) NULL,
    `dimension_key` VARCHAR(8) NULL,
    `quantity` DECIMAL(14, 3) NULL,
    `text` VARCHAR(120) NULL,
    `ticked` BOOLEAN NOT NULL DEFAULT false,
    `ticked_at` DATETIME(3) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `shopping_lines_list_id_ticked_idx`(`list_id`, `ticked`),
    INDEX `shopping_lines_ingredient_id_idx`(`ingredient_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `shopping_line_sources` (
    `id` VARCHAR(191) NOT NULL,
    `line_id` VARCHAR(191) NOT NULL,
    `kind` VARCHAR(8) NOT NULL,
    `recipe_title` VARCHAR(200) NULL,
    `portions` INTEGER NULL,
    `days` VARCHAR(40) NULL,
    `quantity` DECIMAL(14, 3) NULL,
    `unit` VARCHAR(8) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `shopping_line_sources_line_id_idx`(`line_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `shopping_lines` ADD CONSTRAINT `shopping_lines_list_id_fkey` FOREIGN KEY (`list_id`) REFERENCES `shopping_lists`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `shopping_lines` ADD CONSTRAINT `shopping_lines_ingredient_id_fkey` FOREIGN KEY (`ingredient_id`) REFERENCES `ingredients`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `shopping_line_sources` ADD CONSTRAINT `shopping_line_sources_line_id_fkey` FOREIGN KEY (`line_id`) REFERENCES `shopping_lines`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
