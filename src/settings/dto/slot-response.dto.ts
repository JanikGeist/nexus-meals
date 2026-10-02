// Response shapes, for the OpenAPI document (the Swagger CLI plugin reads *.dto.ts).

export class SlotView {
  id!: string;
  name!: string;
  kcalTarget!: number;
  /** 0-based, contiguous. */
  position!: number;
}

export class SlotList {
  /** In display order. */
  slots!: SlotView[];
  /** Sum of the slots' targets: the budget of every day. */
  dayTargetKcal!: number;
}
