<script>
  import Icon from './Icon.svelte';
  import { store } from '../lib/store.svelte.js';

  /**
   * Where shared playlists' pages go (server/s3.js): a bucket on Amazon S3, Cloudflare R2,
   * Backblaze B2, or anything else that speaks S3's API. Only the fields the service needs show.
   * Saving checks it (a file put, opened, deleted); keys left blank keep the saved ones.
   * onsaved(warnings) after saving; oncancel shows a Cancel button.
   */
  let { onsaved, oncancel = null, submit = 'Save' } = $props();

  const SERVICES = {
    aws: {
      label: 'Amazon S3',
      steps: 'A bucket whose files anyone can read (Block public access off, and a bucket policy allowing it), and an IAM user’s access key allowed to put and delete objects in it.',
    },
    r2: {
      label: 'Cloudflare R2',
      steps: 'In R2: a bucket with its public r2.dev address turned on (the bucket’s Settings), and an API token with Object Read & Write for it (Manage API tokens), which gives the keys and the S3 API address.',
    },
    b2: {
      label: 'Backblaze B2',
      steps: 'A Public bucket, and an application key that can write to it. The endpoint is on the bucket’s page.',
    },
    other: {
      label: 'Other',
      steps: 'Any storage that speaks Amazon S3’s API: MinIO, Wasabi, DigitalOcean Spaces, Garage… Its files must be readable by anyone.',
    },
  };

  const saved = store.info.sharing?.storage ?? null;
  let service = $state(saved ? (SERVICES[saved.provider] ? saved.provider : 'other') : 'aws');
  let f = $state({
    endpoint: saved?.endpoint ?? '',
    region: saved?.region ?? '',
    bucket: saved?.bucket ?? '',
    folder: saved?.folder ?? '',
    publicUrl: saved?.publicUrl ?? '',
    accessKeyId: '',
    secretAccessKey: '',
  });
  let saving = $state(false);
  let error = $state('');

  const needsEndpoint = $derived(service !== 'aws');
  const showRegion = $derived(service === 'aws' || service === 'other');
  const publicRequired = $derived(service === 'r2');

  async function save(e) {
    e.preventDefault();
    error = '';
    if (needsEndpoint && !f.endpoint.trim()) return (error = 'Enter the storage’s S3 API address (its endpoint).');
    if (!f.bucket.trim() && !(service === 'r2' && /r2\.cloudflarestorage\.com\/[^/]+/.test(f.endpoint))) return (error = 'Enter the bucket’s name.');
    if (publicRequired && !f.publicUrl.trim()) return (error = 'Enter the bucket’s public address (its r2.dev address, or your own domain).');
    if (!saved && (!f.accessKeyId.trim() || !f.secretAccessKey.trim())) return (error = 'Enter both keys.');
    saving = true;
    try {
      const body = { ...f, endpoint: needsEndpoint ? f.endpoint : '', region: showRegion ? f.region : '' };
      const { warnings = [] } = await store.saveSettings({ shareStorage: body });
      f.accessKeyId = '';
      f.secretAccessKey = '';
      onsaved?.(warnings);
    } catch (err) {
      error = err.message;
    } finally {
      saving = false;
    }
  }
</script>

<form class="storage" onsubmit={save} novalidate>
  <div class="services" role="radiogroup" aria-label="Storage service">
    {#each Object.entries(SERVICES) as [key, s] (key)}
      <button type="button" role="radio" aria-checked={service === key} class={['svc', { on: service === key }]} onclick={() => (service = key)}>{s.label}</button>
    {/each}
  </div>
  <p class="steps">{SERVICES[service].steps}</p>

  <div class="grid">
    {#if needsEndpoint}
      <label class="wide">
        <span>Endpoint <small>the S3 API address</small></span>
        <input
          class="input mono"
          bind:value={f.endpoint}
          placeholder={service === 'r2' ? 'https://<account id>.r2.cloudflarestorage.com' : service === 'b2' ? 'https://s3.us-west-004.backblazeb2.com' : 'https://s3.example.com'}
          autocomplete="off"
          spellcheck="false"
        />
      </label>
    {/if}
    <label>
      <span>Bucket</span>
      <input class="input mono" bind:value={f.bucket} placeholder={service === 'r2' ? '(or at the end of the endpoint)' : 'my-playlists'} autocomplete="off" spellcheck="false" />
    </label>
    <label>
      <span>Folder <small>optional</small></span>
      <input class="input mono" bind:value={f.folder} placeholder="playlists" autocomplete="off" spellcheck="false" />
    </label>
    {#if showRegion}
      <label>
        <span>Region <small>{service === 'aws' ? 'default us-east-1' : 'if it asks for one'}</small></span>
        <input class="input mono" bind:value={f.region} placeholder={service === 'aws' ? 'us-east-1' : 'us-east-1'} autocomplete="off" spellcheck="false" />
      </label>
    {/if}
    <label class={{ wide: !showRegion }}>
      <span>Public address <small>{publicRequired ? 'where anyone opens its files' : 'optional: a domain of your own'}</small></span>
      <input
        class="input mono"
        bind:value={f.publicUrl}
        placeholder={service === 'r2' ? 'https://pub-….r2.dev' : 'https://music.example.com'}
        autocomplete="off"
        spellcheck="false"
      />
    </label>
    <label>
      <span>Access key ID</span>
      <input class="input mono" bind:value={f.accessKeyId} placeholder={saved ? `${saved.accessKeyId} (saved)` : ''} autocomplete="off" spellcheck="false" />
    </label>
    <label>
      <span>Secret access key</span>
      <input class="input mono" type="password" bind:value={f.secretAccessKey} placeholder={saved ? '(saved)' : ''} autocomplete="new-password" spellcheck="false" />
    </label>
  </div>

  <p class="fine">
    <Icon name="lock" />The keys are saved on this computer (<code>{store.info.dataDir}/settings.json</code>), never sent to this page.
    Saving puts a small file in the bucket, opens it from its public address and deletes it, to be sure it all works.
  </p>
  {#if error}<p class="error" role="alert"><Icon name="alert" />{error}</p>{/if}

  <div class="buttons">
    {#if oncancel}<button type="button" class="btn ghost" onclick={oncancel}>Cancel</button>{/if}
    <button type="submit" class="btn primary" disabled={saving}>{saving ? 'Checking…' : submit}</button>
  </div>
</form>

<style>
  .storage {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }
  .services {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }
  .svc {
    padding: 6px 12px;
    border: 1px solid var(--border-2);
    border-radius: 999px;
    background: none;
    color: var(--text-2);
    font-size: 12.5px;
    font-weight: 500;
  }
  .svc:hover {
    color: var(--text);
  }
  .svc.on {
    border-color: var(--accent);
    background: color-mix(in srgb, var(--accent) 14%, transparent);
    color: var(--text);
  }
  .steps {
    margin: 0;
    color: var(--text-3);
    font-size: 12.5px;
    line-height: 1.55;
  }
  .grid {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 10px 12px;
  }
  .grid label {
    display: flex;
    flex-direction: column;
    gap: 5px;
    min-width: 0;
  }
  .grid .wide {
    grid-column: 1 / -1;
  }
  .grid span {
    color: var(--text-2);
    font-size: 12px;
    font-weight: 600;
  }
  .grid small {
    margin-left: 4px;
    color: var(--text-3);
    font-weight: 500;
  }
  .mono {
    font-family: ui-monospace, 'JetBrains Mono', 'SF Mono', Menlo, monospace;
    font-size: 12.5px;
  }
  .fine {
    margin: 0;
    color: var(--text-3);
    font-size: 12px;
    line-height: 1.6;
  }
  .fine :global(svg) {
    display: inline-block;
    margin: 0 6px -2px 0;
  }
  .error {
    display: flex;
    align-items: center;
    gap: 8px;
    margin: 0;
    color: var(--danger);
    font-size: 13px;
  }
  .buttons {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
  }
  @media (max-width: 560px) {
    .grid {
      grid-template-columns: 1fr;
    }
  }
</style>
