# sigmashake-voice-dictation — Encryption at rest

What sigmashake-voice-dictation encrypts, with what algorithm, and where the keys live.
Attestation map for the SOC 2 CC6.7 control.

## Summary

| Surface | Encryption | Key custody | Key rotation |
|---|---|---|---|
| Local SQLite / file storage | filesystem-level (OS) | OS keyring (where present) | with OS account |
| Vault-stored secrets | AES-GCM-256 envelope | Cloudflare Secrets Store master key | Quarterly |


## Application-layer encryption

For data where storage-layer encryption is not enough — typically because
we want to limit which Workers can decrypt — we add an application-layer
envelope using AES-GCM-256 keyed by `SIGMASHAKE_VOICE_DICTATION_DEK_MASTER`
in the secrets store.

## Key rotation

- **Storage-layer keys.** Provider-managed; we inherit the rotation cadence.
- **Application-layer keys.** Quarterly overlap rotation: a new `_V2` secret
  is added, every encrypted row is re-encrypted on next write, then the
  `_V1` secret is removed once the audit confirms no `_V1` reads remain.

## Audit

The encryption posture is reviewed every quarter as part of the SOC 2
evidence cycle. Any deviation (e.g. a temporary plaintext column to
support a migration) is logged as an explicit exception.
