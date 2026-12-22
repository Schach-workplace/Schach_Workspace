import { useEffect, useId, useState } from 'react';
import { Field, FieldLabel } from '@/components/ui/field';
import { SelectOption, WorkspaceSelect } from '@/components/ui/workspace-select';
import {
  callDevicePreferences,
  deviceLabel,
  devicePreferenceScope,
  devicesOf,
  resolveDevice,
  saveCallDeviceChoice,
  speakerSelectionNote,
  type CallDeviceInfo,
} from '../../../shared/communication/callDevices';
import {
  listWebDevices,
  loadWebDevicePreferences,
  watchWebDevices,
  webSpeakerSelection,
} from '../calls/devices/webDevices';

/** The in-call device controls apply this saved choice when media connects. */
export function MeetingSpeakerChoice({
  userId,
  checked,
  disabled,
}: {
  userId: string;
  checked: boolean;
  disabled: boolean;
}) {
  const scope = devicePreferenceScope(globalThis.location?.origin ?? '', userId);
  const labelId = useId();
  const supported = webSpeakerSelection();
  const [outputs, setOutputs] = useState<CallDeviceInfo[]>([]);
  const [selected, setSelected] = useState('');
  useEffect(() => {
    if (!supported || !checked) return;
    let live = true;
    const refresh = async () => {
      await loadWebDevicePreferences();
      const list = devicesOf('audiooutput', await listWebDevices());
      if (!live) return;
      setOutputs(list);
      setSelected(
        resolveDevice('audiooutput', list, callDevicePreferences.get(scope).audiooutput)
          ?.deviceId ?? '',
      );
    };
    void refresh();
    const unsubscribe = watchWebDevices(() => void refresh());
    return () => {
      live = false;
      unsubscribe();
    };
  }, [supported, checked, scope]);
  if (!supported) return <p>{speakerSelectionNote(false)}</p>;
  return (
    <Field>
      <FieldLabel htmlFor={labelId}>Speaker</FieldLabel>
      <WorkspaceSelect
        id={labelId}
        value={selected}
        disabled={disabled || !outputs.length}
        onValueChange={(id) => {
          const output = outputs.find((item) => item.deviceId === id);
          if (!output) return;
          saveCallDeviceChoice(scope, 'audiooutput', { deviceId: id, label: output.label });
          setSelected(id);
        }}
      >
        {!outputs.length && <SelectOption value="">System default</SelectOption>}
        {outputs.map((output, index) => (
          <SelectOption key={output.deviceId} value={output.deviceId}>
            {deviceLabel(output, 'audiooutput', index)}
          </SelectOption>
        ))}
      </WorkspaceSelect>
    </Field>
  );
}
