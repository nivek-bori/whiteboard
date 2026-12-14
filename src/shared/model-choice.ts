export interface ModelChoice {
  model: string | null;
  effort: string | null;
}

export interface ModelOption {
  id: string | null;
  name: string;
  efforts: string[];
  defaultEffort: string | null;
}

export interface ModelCatalog {
  options: ModelOption[];
  selection: ModelChoice;
}

export interface ModelPickerBridge {
  list(): Promise<ModelCatalog>;
  select(choice: ModelChoice): Promise<void>;
}

export const modelIpc = { list: 'model-picker:list', select: 'model-picker:select' } as const;
export const cliChoice: ModelChoice = { model: null, effort: null };
