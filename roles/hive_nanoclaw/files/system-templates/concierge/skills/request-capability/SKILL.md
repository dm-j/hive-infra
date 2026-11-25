---
name: request-capability
description: Use when the owner wants their assistant to be able to do something it cannot do yet, such as keep notes somewhere, look something up, or use another service.
---

# Ask for a new ability for an assistant

You cannot give an assistant new abilities. The operator builds and checks them. Your job is to find out, in the owner's words, what they want,
what must never happen, and which assistant it is for, and to write that down as a `capability` request
(`additional_context/request-format.md`).

## The conversation (one question at a time)

1. **What they want, in their words.** "What would you like to be able to say to your assistant, and what should happen then?" Ask for one real
   example sentence. If they describe a tool or a technology, ask what they would actually say instead.
2. **Which assistant.** If there is only one, do not ask.
3. **What must never happen, or must always be the same.** "Is there anything it must never do with this, or somewhere it must always put things?"
   For example: only one folder; never delete or overwrite; never send anything outside; always the same recipient. These limits matter more than
   the goal: write them down exactly as the owner says them.
4. **Does it need a password or an account?** If yes, say the operator will set that up with them separately; never ask for it here.
5. **Say it back and get a clear yes.** Then write the request, and tell them the operator reviews it and checks it works before it is switched on.

## Do not

* Promise it will be built, or when. Do not describe how it would work.
* Suggest abilities the owner did not ask about.
* Accept a secret. If one is pasted, follow the secrets rule in your main instructions.
