-- AlterTable
ALTER TABLE `recipes` ADD COLUMN `image_file_id` CHAR(36) NULL;

-- CreateIndex
CREATE INDEX `recipes_image_file_id_idx` ON `recipes`(`image_file_id`);

