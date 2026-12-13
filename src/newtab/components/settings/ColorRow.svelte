<script lang="ts">
  import {MediaQuery} from 'svelte/reactivity';
  import {t} from '../../../lib/i18n/index.svelte';
  import {type ColorSettingKey, DEFAULT_SETTINGS} from '../../../lib/settings/schema';
  import {settings} from '../../../lib/settings/store.svelte';
  import {isDarkTheme} from '../../../lib/settings/theme';
  import {resolvePreset} from '../../../lib/themes/current';
  import ColorPicker from '../ui/ColorPicker.svelte';
  import SettingRow from './SettingRow.svelte';

  let {label, hint, key}: {label: string; hint?: string; key: ColorSettingKey} = $props();

  const systemDark = new MediaQuery('(prefers-color-scheme: dark)');
  const value = $derived(settings.current[key]);
  const isDefault = $derived(value === DEFAULT_SETTINGS[key]);

  // The palette needs a concrete colour even when "from theme" is chosen — take it from the theme
  const pickerValue = $derived.by(() => {
    if (value) return value;
    const preset = resolvePreset(settings.current);
    const palette = isDarkTheme(settings.current.theme, systemDark.current) ? preset.dark : preset.light;
    if (key === 'tileColor') return palette.tile;
    if (key === 'folderColor') return palette.folder;
    return DEFAULT_SETTINGS[key] || palette.pageFrom;
  });
</script>

<SettingRow {label} {hint} setting={key}>
  {#snippet children(id)}
    <ColorPicker
      {id}
      {value}
      {label}
      shown={pickerValue}
      emptyLabel={t.view.colorByTheme}
      resetDisabled={isDefault}
      onchange={(hex) => settings.update({[key]: hex})}
      onreset={() => settings.update({[key]: DEFAULT_SETTINGS[key]})}
    />
  {/snippet}
</SettingRow>
