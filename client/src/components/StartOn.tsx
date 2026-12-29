import { modelOptions } from './TargetList';
import { Dropdown } from './Dropdown';
import { loginFrom, loginOptions, loginValue, useAccounts } from './useAccounts';
import { useModels } from './useModels';

/** What a new terminal of an AI tool starts on. Null leaves it to the tool or the app. */
export interface StartChoice {
  model: string | null;
  accountId: number | null;
}
export const NO_CHOICE: StartChoice = { model: null, accountId: null };

/** The part of a request for a new session. */
export const startInput = ({ model, accountId }: StartChoice) => ({
  ...(model ? { model } : {}),
  ...(accountId !== null ? { accountId } : {}),
});

export function StartOn({
  providerId,
  choice,
  onChange,
}: {
  providerId: string;
  choice: StartChoice;
  onChange: (choice: StartChoice) => void;
}) {
  const models = useModels(providerId);
  const logins = loginOptions(useAccounts(), providerId, choice.accountId);
  return (
    <>
      <Dropdown
        label="Model"
        value={choice.model ?? ''}
        options={modelOptions(models, choice.model)}
        onChange={(model) => onChange({ ...choice, model: model || null })}
      />
      {logins && (
        <Dropdown
          label="Login"
          value={loginValue(choice.accountId)}
          options={logins}
          onChange={(value) => onChange({ ...choice, accountId: loginFrom(value) })}
        />
      )}
    </>
  );
}
