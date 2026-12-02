<script lang="ts">
  import Copy from '@lucide/svelte/icons/copy';
  let { code, url, close }: { code: string; url: string; close: () => void } = $props();
  let copied = $state(false);
  const show = (n: HTMLDialogElement) => n.showModal();
  const copy = async () => { await navigator.clipboard.writeText(`Server address: ${url}\nInvite code: ${code}`); copied = true; };
</script>
<dialog use:show onclose={close}>
  <h2>Invite code</h2>
  <p>Give this to one person. It works once, within 7 days, and is not shown again.</p>
  <code>{url}<br />{code}</code>
  <footer><button onclick={copy}><Copy size={15} />{copied ? 'Copied' : 'Copy address and code'}</button><button class="main" onclick={close}>Done</button></footer>
</dialog>
<style>
  dialog { border: 1px solid var(--line); border-radius: 14px; padding: 22px; width: 440px; background: var(--sheet); color: var(--ink); box-shadow: 0 24px 60px rgb(20 30 50 / .28); }
  dialog::backdrop { background: rgb(20 30 50 / .25); }
  h2 { margin: 0 0 10px; font-size: 17px; } p { margin: 0 0 12px; color: var(--slate); }
  code { display: block; font: 14px/1.6 ui-monospace, monospace; padding: 10px; border-radius: 8px; background: var(--bg); overflow-wrap: anywhere; user-select: all; }
  footer { display: flex; justify-content: flex-end; gap: 6px; margin-top: 14px; } footer button { display: flex; align-items: center; gap: 8px; }
</style>
