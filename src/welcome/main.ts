// "Thanks for installing" page: opened once after installation from a store (see background/index.ts)
import {mount} from 'svelte';
import {setLanguage} from '../lib/i18n/index.svelte';
import {loadSettings} from '../lib/settings/storage';
import {installTooltips} from '../lib/tooltip';
import '../newtab/styles/index.css';
import Welcome from './Welcome.svelte';

installTooltips();

loadSettings()
  .then(({language}) => setLanguage(language))
  .catch((error) => console.error('Failed to load settings', error));

mount(Welcome, {target: document.getElementById('app')!});
