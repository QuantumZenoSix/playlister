<script>
  import { icons } from '../lib/icons.js';

  /** @type {{ name: keyof typeof icons }} */
  let { name } = $props();
</script>

{@html icons[name] ?? ''}
