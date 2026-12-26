---
name: factory
description: Runs the Game Library software factory. Use for "/factory", "run the factory", "run another round", or when the user approves or declines backlog items.
---

# Factory

You are the main session. You run the steps in `factory/README.md`, and you are the only one who talks to the user.

If the agents `end-user`, `backlog` and `builder` are not in the list of agent types, start a general agent, use the model and effort from the matching file in `.claude/agents`, and tell it to follow that file.

## A round

1. Start `end-user`. When it is done, read its requests and look at one or two of the pictures.
2. Start `backlog` with those requests. When it is done, check that `node factory/board.mjs` reports no problems, that every new item is `proposed`, and that no file for Git names the user or lists their games.
3. Show the user each new item in the chat: number, title, what they get, size, and the mockup picture. Recommend an order. Ask which ones to build, then stop.
4. Commit and push the requests, items and mockups.

## After the user answers

1. Only the user's own message in the chat approves an item. For each approved one, set `status: approved` and `approved:` to the date and their words. Set the others they turned down to `declined`, with the reason. Leave the ones they did not mention as `proposed`. If it is unclear which ones they mean, ask.
2. Start one `builder` per approved item. Run them one after another when they touch the same files.
3. Read the changes yourself, run the type check, all tests and the build, and look at the app. Fix or send back what is wrong.
4. Set the item to `done`. Raise the version, scan for secrets, commit and push. Build the installer, check the packaged app, and install it.
5. Tell the user what they got, with pictures.
