import { IsIn, IsOptional, IsString } from "class-validator";

export class ImageQueryDto {
  /** `full` (default) or `thumb` (≤ 400 px WebP). */
  @IsOptional()
  @IsIn(["full", "thumb"])
  size?: "full" | "thumb";

  /** Cache-buster set by the API's image URLs; ignored. */
  @IsOptional()
  @IsString()
  v?: string;
}
