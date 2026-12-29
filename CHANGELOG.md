## [2.54.0](https://github.com/darkanakin41/atelier-ai/compare/v2.53.0...v2.54.0) (2026-12-29)

### Features

* **chat:** add local chat sessions for OpenCode 2 ([840860c](https://github.com/darkanakin41/atelier-ai/commit/840860c8b7217b046bcaa3fa9b7bada08bc788ac)), closes [#73](https://github.com/darkanakin41/atelier-ai/issues/73)

### Bug Fixes

* **chat:** keep OpenCode chats in step with the server ([b4fb9a4](https://github.com/darkanakin41/atelier-ai/commit/b4fb9a480a7388cf3bf9bf5ac736980aa936f3b8)), closes [#73](https://github.com/darkanakin41/atelier-ai/issues/73)

### Documentation

* **changelog:** sync v2.53.0 [skip ci] ([4419f95](https://github.com/darkanakin41/atelier-ai/commit/4419f95adc8736268326f0662051220a7a18d2bd))

## [2.53.0](https://github.com/darkanakin41/atelier-ai/compare/v2.52.0...v2.53.0) (2026-12-29)

### Features

* **chat:** ask before a chat starts in an untrusted folder ([80ea155](https://github.com/darkanakin41/atelier-ai/commit/80ea15537b9f1577357cfffa2849c3a4b4c409ae)), closes [#73](https://github.com/darkanakin41/atelier-ai/issues/73)

### Bug Fixes

* **chat:** do not show a pane that asks for trust as starting ([842a239](https://github.com/darkanakin41/atelier-ai/commit/842a239fe57762735e100a8d1e3eed54ebd8bee1))

### Documentation

* **changelog:** sync v2.52.0 [skip ci] ([190ae37](https://github.com/darkanakin41/atelier-ai/commit/190ae37502299af20e1671de3687a20f37183a39))

## [2.52.0](https://github.com/darkanakin41/atelier-ai/compare/v2.51.0...v2.52.0) (2026-12-29)

### Features

* **chat:** add experimental chat sessions for Claude Code ([e444977](https://github.com/darkanakin41/atelier-ai/commit/e444977d9ccacf0548945a473b2b27e28fa5b7e7)), closes [#73](https://github.com/darkanakin41/atelier-ai/issues/73)
* **chat:** change mode, model and effort, and open a terminal as a chat ([c3af6e3](https://github.com/darkanakin41/atelier-ai/commit/c3af6e35645625bfbdcc15c0de428d65c8686ef9)), closes [#73](https://github.com/darkanakin41/atelier-ai/issues/73)
* **chat:** run chat sessions on SSH hosts ([4c2a979](https://github.com/darkanakin41/atelier-ai/commit/4c2a979ce23c46bc5c9b9c6bc840f4560aa184f1)), closes [#73](https://github.com/darkanakin41/atelier-ai/issues/73)

### Bug Fixes

* **chat:** keep unsent text, stop unread messages and follow /clear ([d769a89](https://github.com/darkanakin41/atelier-ai/commit/d769a8939c62681fdcb059affa068a004752280c)), closes [#73](https://github.com/darkanakin41/atelier-ai/issues/73)

### Documentation

* **changelog:** sync v2.51.0 [skip ci] ([3be2a6d](https://github.com/darkanakin41/atelier-ai/commit/3be2a6d4003f19cbf2ae8c559a695ba0e20900f0))

## [2.51.0](https://github.com/darkanakin41/atelier-ai/compare/v2.50.1...v2.51.0) (2026-12-28)

### Features

* **compare:** offer the Branch scope on the Compare page ([0c6d197](https://github.com/darkanakin41/atelier-ai/commit/0c6d1974d49ed9e5b7669df61f6f6891b9efdd30))
* **git:** add a hook and a picker for the base of a branch ([7c8e1cb](https://github.com/darkanakin41/atelier-ai/commit/7c8e1cbc6df969f0af9a0ee72fd8fe2ef22c2986))
* **git:** add a hook and a picker for the base of a branch ([63bc92d](https://github.com/darkanakin41/atelier-ai/commit/63bc92db46102a13e96df66afdc4a75afb8437fc))
* **git:** build the address of a new pull request ([4a3b227](https://github.com/darkanakin41/atelier-ai/commit/4a3b2275c5d9c958b817bfdfadae8c415828e32f))
* **git:** name the ignored files that go with a removed worktree ([c6ecc1d](https://github.com/darkanakin41/atelier-ai/commit/c6ecc1db54fa859fcca633b46162ad7f63a965f8))
* **git:** read and remember the base of a branch ([91753a3](https://github.com/darkanakin41/atelier-ai/commit/91753a3cb74e4ad39ba9ad92fc74b0f3a0799c5c))
* **git:** read how far a worktree is from done, and clean it up safely ([41729b8](https://github.com/darkanakin41/atelier-ai/commit/41729b89f1ebfc176cdefc6444ecb61a9eb6397e))
* **git:** tell a linked worktree from the main one ([9aeb81c](https://github.com/darkanakin41/atelier-ai/commit/9aeb81c799ba48d256eceab323ff54ae858ac8ab))
* **review:** add a Branch scope with everything since the branch left its base ([89aff4d](https://github.com/darkanakin41/atelier-ai/commit/89aff4d451eb11a0696a1c01520bb950316b4214))
* **worktrees:** guide the user to finish a worktree ([7e9bcb5](https://github.com/darkanakin41/atelier-ai/commit/7e9bcb5e7174fad01979e917570a55103543e901))

### Bug Fixes

* **review:** count the uncommitted work when Branch is shown before the first diff ([1d28094](https://github.com/darkanakin41/atelier-ai/commit/1d28094a22b23d0709a3e6390b97b24951d7c467))
* **review:** keep the base of the folder shown when a late reload of another one ends ([611f129](https://github.com/darkanakin41/atelier-ai/commit/611f129c2dbee5161ebca11a37204325245669f7))
* **worktrees:** fetch before the user confirms the deletion of branches ([fb4be57](https://github.com/darkanakin41/atelier-ai/commit/fb4be572b66d8290d1a789c9dce3f8f33e0ad94f))
* **worktrees:** finish the clean-up when git leaves links behind ([6e9f818](https://github.com/darkanakin41/atelier-ai/commit/6e9f8189ad948884c6f4e7a9533aaf02efd6d1b5))
* **worktrees:** make the clean-up safer around links, base names and Windows paths ([6ada0e4](https://github.com/darkanakin41/atelier-ai/commit/6ada0e4344f6b53fb0c5503020a6b41f116ce601))
* **worktrees:** never advise deleting a folder by hand because it could not be read ([5af8012](https://github.com/darkanakin41/atelier-ai/commit/5af8012e536948ca765dc2af0e8899caa1dfda70))
* **worktrees:** retry a leftover link, and keep a folder that git still lists ([3fd0538](https://github.com/darkanakin41/atelier-ai/commit/3fd0538a039cdbb662f931f4e1cf3d5287bf4ef8))

### Documentation

* **architecture:** say which base is judged and when links stop a clean-up ([0cb5bbf](https://github.com/darkanakin41/atelier-ai/commit/0cb5bbf4e7bb553096b6242dd6ee3fed0da66e35))
* **changelog:** sync v2.50.1 [skip ci] ([19cadc1](https://github.com/darkanakin41/atelier-ai/commit/19cadc1e981516bf5576e04d86583f679ccbe362))

### Code Refactors

* **review:** move the scope and the branch base of a review to a hook ([0621b12](https://github.com/darkanakin41/atelier-ai/commit/0621b12dcbd0502ece7985e7f7645acc9b1b6ef2))
* **review:** require what the Branch scope needs and read folder diffs in one place ([76bb883](https://github.com/darkanakin41/atelier-ai/commit/76bb883d7a4cc6fea8de924d1da46c070f0d69eb))
* **worktrees:** share the button that opens the finish view ([20d2dea](https://github.com/darkanakin41/atelier-ai/commit/20d2deadc2dd65ce872473ea7a7d9ac0b133fd7e))

### Tests

* **git:** cover merge rules of the user and a branch that moved ([08fab4b](https://github.com/darkanakin41/atelier-ai/commit/08fab4b46a31d879d2198f20448f5b6766887dfa))
* **worktrees:** cover the clean-up choices, a late read and a failed deletion ([4bfc395](https://github.com/darkanakin41/atelier-ai/commit/4bfc39553695c56185b8b62f94257a689b4fdee0))
* **worktrees:** make the link and open folder tests run on Windows ([089c707](https://github.com/darkanakin41/atelier-ai/commit/089c707ff9c16a92821acfc025bf9fa6d22a7e2c))

## [2.50.1](https://github.com/darkanakin41/atelier-ai/compare/v2.50.0...v2.50.1) (2026-12-28)

### Bug Fixes

* **ssh:** ignore the user's connection sharing on Windows ([5cd25f0](https://github.com/darkanakin41/atelier-ai/commit/5cd25f0e6fe187f722981895da3ce3b8579ef008))
* **ssh:** never try to share a connection on Windows ([2cb9488](https://github.com/darkanakin41/atelier-ai/commit/2cb948848fd4246dd6be87dac629ddf2fcd722ad))

### Documentation

* **changelog:** sync v2.50.0 [skip ci] ([b041b6f](https://github.com/darkanakin41/atelier-ai/commit/b041b6f06c954ccf0b2ebb4b0d6ff86c11816b4d))
* **ssh:** say which Windows connections follow the user's ssh config ([915c764](https://github.com/darkanakin41/atelier-ai/commit/915c76485f52431fc9dc73e4d072b3e44cb8fc0f))

## [2.50.0](https://github.com/darkanakin41/atelier-ai/compare/v2.49.1...v2.50.0) (2026-12-26)

### Features

* **git:** list the files that two worktrees both change ([4ec868d](https://github.com/darkanakin41/atelier-ai/commit/4ec868df61c987b5a99d6bc5aceaeadc48333e10))
* **git:** read the changes since a given commit ([b2bcd0a](https://github.com/darkanakin41/atelier-ai/commit/b2bcd0ac38feb7f268bba479f205ef5512f10784))
* **home:** list finished agents to review ([ff36a33](https://github.com/darkanakin41/atelier-ai/commit/ff36a336aa1d53ea04d41fa886a2ece00293353e))
* **panes:** put a removed pane back in its place in the tree ([f7c2aff](https://github.com/darkanakin41/atelier-ai/commit/f7c2aff7b05267a33a39b8f20f7a5da3be7c3a36))
* **panes:** reopen a closed pane ([022a791](https://github.com/darkanakin41/atelier-ai/commit/022a791e7545db2af6310b095ae3c01cf92ed422))
* **review:** compare shared files from the commit both branches share ([21e667d](https://github.com/darkanakin41/atelier-ai/commit/21e667d81c2776ebc363a204d0e269335e7dbf35))
* **review:** warn when two agents change the same file ([6ab2625](https://github.com/darkanakin41/atelier-ai/commit/6ab26257d7bd4c446a0384df22b3d318a0faa1f2))
* **sessions:** remember which agents finished until their work is reviewed ([0756427](https://github.com/darkanakin41/atelier-ai/commit/07564276af16841473896799e37867d16692e98c))
* **terminal:** add a command that prunes leftover scrollback files ([bed730c](https://github.com/darkanakin41/atelier-ai/commit/bed730c160496ba58e2fd79169591a40d70c9d23))

### Bug Fixes

* **a11y:** keep the focus on Home when a warning is dismissed ([cb255ad](https://github.com/darkanakin41/atelier-ai/commit/cb255ad392fe4ff9f92b55eb2ea7e5db8a8fae43))
* count the first message after a launch prompt, and check past a broken submodule ([48fce17](https://github.com/darkanakin41/atelier-ai/commit/48fce174e13ae51e12dafe6daa5da76072e655fc))
* **git:** count a conflicted file as shared the same way over SSH ([26089eb](https://github.com/darkanakin41/atelier-ai/commit/26089eb50799eceacc471e6b0ff71be9c38502c7))
* keep unreviewed work and saved output in more cases ([123c811](https://github.com/darkanakin41/atelier-ai/commit/123c811fbf396eb6904b26dc27720eb266a0e0fc))
* **review:** keep shared file checks and silenced files up to date ([707c1fa](https://github.com/darkanakin41/atelier-ai/commit/707c1fac43f483f7875383407d9de26c245549e5))
* **terminal:** drop what a closed program still prints ([07a351b](https://github.com/darkanakin41/atelier-ai/commit/07a351b784eb14faf071ed97d2bd9fd0b3643db8))
* **terminal:** reset the modes a killed program left on before a new one starts ([6119eac](https://github.com/darkanakin41/atelier-ai/commit/6119eac5772506f09de09e685cdc33c3bf5e0ae1))

### Documentation

* **architecture:** describe reopening a closed pane ([5942258](https://github.com/darkanakin41/atelier-ai/commit/594225803c721481a4b808998d049c503a4f26f6))
* **changelog:** sync v2.49.1 [skip ci] ([29f9113](https://github.com/darkanakin41/atelier-ai/commit/29f911318ea3714402e2f9a1a0b02059881e3f20))
* **sessions:** say what done means before the first message ([16dd2de](https://github.com/darkanakin41/atelier-ai/commit/16dd2de7122d6014a2bb126cb4b5c39f61e28a26))

### Code Refactors

* **compare:** let other views load and show a pair of diffs ([004f371](https://github.com/darkanakin41/atelier-ai/commit/004f371a802ed5ce48ba5d64825ee0cb2cd28e82))
* **workspace:** share how the roots of a workspace are listed ([7837aa0](https://github.com/darkanakin41/atelier-ai/commit/7837aa08da08570662fc235a26dff402a39ef90f))

### Tests

* **e2e:** cover closing and reopening a pane ([b480400](https://github.com/darkanakin41/atelier-ai/commit/b48040080b53292023e69689bd9c3104b20242dc))
* freeze the clock where announcements join ([1f36372](https://github.com/darkanakin41/atelier-ai/commit/1f3637226b0f06d553714b3d006e76f56a96f3f7))

## [2.49.1](https://github.com/darkanakin41/atelier-ai/compare/v2.49.0...v2.49.1) (2026-12-26)

### Bug Fixes

* **terminal:** keep the copy mode cursor in place through redraws ([9ddb63d](https://github.com/darkanakin41/atelier-ai/commit/9ddb63db5dcb296a6ccc24358b3fec5c047b4e28))
* **terminal:** let copy mode reach the whole history and keep composed text out of it ([acea213](https://github.com/darkanakin41/atelier-ai/commit/acea21397a43c50475937950d0303104a21c9908))

### Documentation

* **changelog:** sync v2.49.0 [skip ci] ([182b20d](https://github.com/darkanakin41/atelier-ai/commit/182b20d704f8c0fd09611bf2b9651b1bad9c7a02))
* **terminal:** note the limit of copy mode markers ([1024ae2](https://github.com/darkanakin41/atelier-ai/commit/1024ae26e5b3c7f507e4b587e2f03c5b217be6c8))

### Miscellaneous Chores

* **tauri:** drop unused window permissions and keep the dev server out of the release CSP ([bf89db5](https://github.com/darkanakin41/atelier-ai/commit/bf89db5525b6d8f86595357af46de90271842f4c))
* **tauri:** remove build warnings that depend on the platform ([da52585](https://github.com/darkanakin41/atelier-ai/commit/da525852ee0f8880b76dc457046f6ce7c76e477d))

## [2.49.0](https://github.com/darkanakin41/atelier-ai/compare/v2.48.1...v2.49.0) (2026-12-24)

### Features

* **diff:** keep file names readable in the changes list ([b96b98b](https://github.com/darkanakin41/atelier-ai/commit/b96b98bf1f78d7e679dbc1d71e20bb0b930b5e68))
* **diff:** offer the push where the commit was made ([ee8f4bb](https://github.com/darkanakin41/atelier-ai/commit/ee8f4bb1f8e7bab5c179ea15f2f9a2e0cdedd269))
* **home:** put live sessions above the counters ([478c612](https://github.com/darkanakin41/atelier-ai/commit/478c612ecd5c84c4785567bb60642113bd7ac362))
* **review:** use the whole window when it is small ([760fbc8](https://github.com/darkanakin41/atelier-ai/commit/760fbc8f0a7d5c3acb57f135b751e4395d0ae87d))

### Bug Fixes

* **a11y:** raise the faint key hints above 4.5:1 ([4ed1594](https://github.com/darkanakin41/atelier-ai/commit/4ed1594dc8f68af5cf9cd65251d42cee426bb801))
* **a11y:** speak every status change once, and no muted one ([e19273e](https://github.com/darkanakin41/atelier-ai/commit/e19273e9582942c774ef64c5c7ce21fd2caa7a0c))
* **a11y:** stop a run of announcements from repeating itself ([2ac5135](https://github.com/darkanakin41/atelier-ai/commit/2ac5135154977d1c717db7635b2d680313419ae9))
* **diff:** keep the stage buttons whole in a narrow file list ([64d88c6](https://github.com/darkanakin41/atelier-ai/commit/64d88c677a1adb4fb7ac7bbc955d70fd9042ccf2))
* **git:** keep the push offer and its messages accurate ([0814192](https://github.com/darkanakin41/atelier-ai/commit/0814192c33edcc99c2ed6802290a2ea430086b10))
* **git:** keep the push offer to the branch and the root it is for ([da6348c](https://github.com/darkanakin41/atelier-ai/commit/da6348cd4d1875b82ca4b1947f7d504d208a9e16))
* **home:** keep the key that opens the queue out of the queue ([11eb555](https://github.com/darkanakin41/atelier-ai/commit/11eb5552b59ab5069c750d030a4eef24994b6b58))
* **home:** say when a blocked command is cut or was not fully read ([2a62496](https://github.com/darkanakin41/atelier-ai/commit/2a62496142093ea27230b90fbca70a5ac8d0d834))
* **panes:** give a pane the keyboard when a page closes onto it ([e293b3e](https://github.com/darkanakin41/atelier-ai/commit/e293b3e369a6dc052f725b5f62bf17ee7614e78d))
* **panes:** keep the focus and the reading delay when the panes change ([2966746](https://github.com/darkanakin41/atelier-ai/commit/29667468aaab417f9f275c8a67635b9d99346b2c))
* **panes:** keep the pane title on one line at every width ([fa0488c](https://github.com/darkanakin41/atelier-ai/commit/fa0488cac678cc018f5aa7dc1ce67d2c95563934))
* **review:** give the panel its width back when another workspace replaces a review ([b51aa7a](https://github.com/darkanakin41/atelier-ai/commit/b51aa7a5ce4a746a686004ea2bab34027a12edc4))
* **review:** keep focus, layers and widths right around a full-window review ([23aca88](https://github.com/darkanakin41/atelier-ai/commit/23aca8873366c315580686289a95fbfdf7072162))
* **review:** lock the panes in the same frame that a review covers them ([fcf6343](https://github.com/darkanakin41/atelier-ai/commit/fcf6343b9d566c7a735581e185aac613d93304ba))
* **sidebar:** count the agents that need you behind a filter ([b1ec4df](https://github.com/darkanakin41/atelier-ai/commit/b1ec4df8a953d0026aed05ae1a5cdb99df1ac260))
* **sidebar:** keep the Escape that cancels a rename from closing the page ([a3c60fc](https://github.com/darkanakin41/atelier-ai/commit/a3c60fc6d836c9fc5b686a852b5cd5637865e7e4))
* **status:** say "Needs you" everywhere for a blocked agent ([f737f81](https://github.com/darkanakin41/atelier-ai/commit/f737f81a6b9adb46627886950183ce1d02ee6108))
* **status:** show a blocked agent once globally and once per place ([737c65c](https://github.com/darkanakin41/atelier-ai/commit/737c65ca627baf38203b4999b1da4f645f5bd057))
* **ui:** give every icon button a real 24px box ([5de6934](https://github.com/darkanakin41/atelier-ai/commit/5de69347a30e918122b393e45db53de20fafb62b))
* **ui:** start every page title at the same left edge ([22c1b70](https://github.com/darkanakin41/atelier-ai/commit/22c1b7062d6ac6df8e1971bf4f04bb0965bb8b52))

### Documentation

* **architecture:** describe the current status signals ([b2ec663](https://github.com/darkanakin41/atelier-ai/commit/b2ec663b1ce55a29afe92384d7eae9ffd0ba68b5))
* **architecture:** describe the full-window review and the commit bar ([e60b1ec](https://github.com/darkanakin41/atelier-ai/commit/e60b1ec8968a5523d536ec310bfe5b830e50eb9a))
* **architecture:** describe the push offer and the way out of a review ([8b59cec](https://github.com/darkanakin41/atelier-ai/commit/8b59cecf643799d4a058b72edbf365abaf5dfeed))
* **changelog:** sync v2.48.1 [skip ci] ([73c6a7c](https://github.com/darkanakin41/atelier-ai/commit/73c6a7c853cd53ad52a427dd506cfd1ac77230bc))

### Code Refactors

* **diff:** remove the hunk checkboxes ([b863957](https://github.com/darkanakin41/atelier-ai/commit/b863957eefd79140450b0d6c8f6215f0bc11c5bd))
* **git:** use plural for the ahead and behind counts ([cb5bc3b](https://github.com/darkanakin41/atelier-ai/commit/cb5bc3b07f7790bb565e4017f053b0aee19e8e92))
* **review:** move the state of a review out of WorkspacePanel ([c7184fa](https://github.com/darkanakin41/atelier-ai/commit/c7184faa2a7cad252e8cd68510280ce4aa750a1d))

### Tests

* **accounts:** keep the session wording off a signed-out account ([329630b](https://github.com/darkanakin41/atelier-ai/commit/329630b1f30c2327da2e17c81c637fc741feb12e))
* **e2e:** cover a full-window review over a fullscreen pane, at another scale and in a growing window ([31d9088](https://github.com/darkanakin41/atelier-ai/commit/31d90884c3e162d2afa26711cc5c14770a6195d5))
* **e2e:** follow Home's status line title and the focus of a narrowed header ([65a195c](https://github.com/darkanakin41/atelier-ai/commit/65a195c2de9e7973392d07645c6ec34861f26c6c))
* **git:** look for a commit's files by name and directory ([fa039ff](https://github.com/darkanakin41/atelier-ai/commit/fa039ffdd87cae1f40ea02a05ef4a295fe461e9b))
* **review:** cover the shortcuts that would focus a hidden pane ([c1182c0](https://github.com/darkanakin41/atelier-ai/commit/c1182c051e4dcf417bfe71f9f4ef121199254e24))
* **status:** count two blocked sessions in the status line ([5514649](https://github.com/darkanakin41/atelier-ai/commit/5514649ebab41cc9c5065b36616bd225564ebbf8))

## [2.48.1](https://github.com/darkanakin41/atelier-ai/compare/v2.48.0...v2.48.1) (2026-12-24)

### Bug Fixes

* **desktop:** say in the toolbar and status bar when lines were not counted ([cfcc4d5](https://github.com/darkanakin41/atelier-ai/commit/cfcc4d5238bb186a507dfb10345f97faff1186f1))
* **desktop:** stop when a host resumes a transcript never offered ([f6a7c35](https://github.com/darkanakin41/atelier-ai/commit/f6a7c3589cdbb466e8402827623fea217413f610))
* **diff:** bound what a refresh reads of a large untracked file ([7077077](https://github.com/darkanakin41/atelier-ai/commit/7077077a6471a75645711e439b25e924e84233c3))
* **diff:** cap large untracked files the same everywhere, and say so ([5ed8a84](https://github.com/darkanakin41/atelier-ai/commit/5ed8a84f34da8b5003fa957dea145d2d61831a21))
* **diff:** retry a failed remote git status with every poll ([71d8c4e](https://github.com/darkanakin41/atelier-ai/commit/71d8c4ec4e937e7c161d9a0130269dfa4912f73a))
* **ssh:** end a timed-out command while its connection is still open ([fe5dc65](https://github.com/darkanakin41/atelier-ai/commit/fe5dc65caf3071619893ebf521f151eb12064546))
* **ssh:** follow the whole ssh config and harden the shared poll ([aed732e](https://github.com/darkanakin41/atelier-ai/commit/aed732e9bdda7c9a43069947afaa6be34a4a34d7))
* **ssh:** never reopen a shared connection under an outdated config ([cb1bf9c](https://github.com/darkanakin41/atelier-ai/commit/cb1bf9c17b44cd8dcb514dbc51fc33c3f149f964))
* **ssh:** slow a pane's polls once its host was edited ([cb7afa9](https://github.com/darkanakin41/atelier-ai/commit/cb7afa93c2124f0abf30d6fcd2d75a27b3dd18eb))

### Performance Improvements

* **desktop:** keep the workspace panel out of background status events ([260042c](https://github.com/darkanakin41/atelier-ai/commit/260042c4cd6d0920b84c1d0d38e19bcfc8851084))
* **desktop:** read only the new lines of a session transcript ([6d55c38](https://github.com/darkanakin41/atelier-ai/commit/6d55c38b377ecbffe513ef1750e1ce3d78a12ce5))
* **diff:** compare and highlight only the lines on screen ([c2f82c6](https://github.com/darkanakin41/atelier-ai/commit/c2f82c62ccf5de0efe9b7aaafe0ebb212635cb98))
* **diff:** keep the files that a refresh did not change ([ece36ef](https://github.com/darkanakin41/atelier-ai/commit/ece36ef521f07b2131308e279004b14cf09eea49))
* **ssh:** share one connection and one status poll per host ([051647a](https://github.com/darkanakin41/atelier-ai/commit/051647aabd8a3a4a50d44977846de63918e20118))

### Documentation

* **changelog:** sync v2.48.0 [skip ci] ([72068f5](https://github.com/darkanakin41/atelier-ai/commit/72068f5865678bcc63149825e093687f04b25e84))

### Code Refactors

* **desktop:** share the complete-lines rule with the remote poll ([730b209](https://github.com/darkanakin41/atelier-ai/commit/730b2098a4cb0bdd5abd5e7a198e2fe41b4e5015))
* **desktop:** share the end of the last complete line ([167aec8](https://github.com/darkanakin41/atelier-ai/commit/167aec8577498c99c8fb6e86a630eece721851bc))

### Tests

* **desktop:** check that the redraw counters count ([427dc13](https://github.com/darkanakin41/atelier-ai/commit/427dc13ff54c65b9fd0c31be84d67dabe06d1f0f))
* **desktop:** use local dates in the usage tests ([c59f482](https://github.com/darkanakin41/atelier-ai/commit/c59f482ca72bbdb8bbe59a6f942c7e8882053980))

## [2.48.0](https://github.com/darkanakin41/atelier-ai/compare/v2.47.0...v2.48.0) (2026-12-23)

### Features

* **desktop:** identify the whole content of each changed file ([2fcf8b3](https://github.com/darkanakin41/atelier-ai/commit/2fcf8b3e4aab65009df64db56b65b05e38a07bc9))

### Bug Fixes

* **desktop:** compare file content and open the code from Compare ([d4f30e6](https://github.com/darkanakin41/atelier-ai/commit/d4f30e6321cf4b1801eaf89e9faf9ecc837e3232))
* **desktop:** make checkout and cherry-pick deliberate while agents work ([8372f73](https://github.com/darkanakin41/atelier-ai/commit/8372f739225879555d18be992e1f2170c252c388)), closes [#40](https://github.com/darkanakin41/atelier-ai/issues/40)
* **desktop:** mask remote URL credentials in git and ssh errors ([8c7fdf6](https://github.com/darkanakin41/atelier-ai/commit/8c7fdf6009251cc178e4c9963d422569d06ab53a)), closes [#36](https://github.com/darkanakin41/atelier-ai/issues/36)
* **desktop:** offer a worktree only for a branch without one ([6b736b7](https://github.com/darkanakin41/atelier-ai/commit/6b736b7600557c089695df7b137d7643fdd1c905))
* **desktop:** pace terminal output and never block on terminal input ([8e94e1b](https://github.com/darkanakin41/atelier-ai/commit/8e94e1b462f7904c57f87e43b1fbfbac6ac81af4)), closes [#32](https://github.com/darkanakin41/atelier-ai/issues/32)
* **desktop:** read a branch that tracks a URL as having no upstream ([737873b](https://github.com/darkanakin41/atelier-ai/commit/737873bf681b6e76fde5bdfed95b93aea99debf4))
* **desktop:** read remote diffs the same whatever the host's git config ([8cbaf50](https://github.com/darkanakin41/atelier-ai/commit/8cbaf505ace718af43f6eced2547efc437b98c1c))
* **desktop:** read unusual names, links and recreated files like git does ([59101d5](https://github.com/darkanakin41/atelier-ai/commit/59101d52c74547cc2ad96f9a80a54838d846a98b))
* **desktop:** report failed git reads instead of empty results ([716a6c0](https://github.com/darkanakin41/atelier-ai/commit/716a6c0dc7a17954ea2c96c152f62f3925f6a487)), closes [#36](https://github.com/darkanakin41/atelier-ai/issues/36)
* **desktop:** show git errors where the panels looked clean ([9ac0b5e](https://github.com/darkanakin41/atelier-ai/commit/9ac0b5ead7f608bffc4b8f0f5f4fd1477bebd594)), closes [#36](https://github.com/darkanakin41/atelier-ai/issues/36)
* **desktop:** show merge and root commits whatever the host's git config ([2c47284](https://github.com/darkanakin41/atelier-ai/commit/2c47284de90f013ed2d3c257864559be4375221e))
* **desktop:** show the stage state on the stage button ([b2803fc](https://github.com/darkanakin41/atelier-ai/commit/b2803fc640289deeacfec6e4fd94030fe6a6ec3d))
* **desktop:** slow a hidden window's programs later and print the exit last ([4abd4e5](https://github.com/darkanakin41/atelier-ai/commit/4abd4e53e713073423e95e5c85da4f39a7e5c18f))
* **desktop:** tell partly staged files apart from staged ones ([5886c0c](https://github.com/darkanakin41/atelier-ai/commit/5886c0cc4ae23cdb3bd34e946dc9a84621f93f76)), closes [#40](https://github.com/darkanakin41/atelier-ai/issues/40)

### Documentation

* **architecture:** correct the stage state and worktree offer ([6af030b](https://github.com/darkanakin41/atelier-ai/commit/6af030b93b69e9f55ae630499c8059bb8449fc10))
* **architecture:** say that Compare checks remote folders too ([f13c654](https://github.com/darkanakin41/atelier-ai/commit/f13c6540b1d4d223204bd5e1feaf5905c79816ab))
* **changelog:** sync v2.47.0 [skip ci] ([ebfe977](https://github.com/darkanakin41/atelier-ai/commit/ebfe977e0010590ad8bfb9d6f5da9aa7fbc69a01))

### Code Refactors

* **desktop:** load a commit's diff through one hook ([ba20644](https://github.com/darkanakin41/atelier-ai/commit/ba2064432dd170b21293fe8305d2d8dc75b629b2))

### Tests

* **connectors:** compare equal amounts of masking work ([046e7a6](https://github.com/darkanakin41/atelier-ai/commit/046e7a6333e9a80553bd5c7b103ca8bf23e371e0))
* **connectors:** compare masking times instead of using a time limit ([ca4d83d](https://github.com/darkanakin41/atelier-ai/commit/ca4d83d6cb08b2d4f429d3b7e2c967048f8887b2))
* **desktop:** cover the remote status read of an unreachable host ([0994a28](https://github.com/darkanakin41/atelier-ai/commit/0994a287a1666b23e54c402a71e33d32c35383ad))
* **desktop:** cover the stage toggle, stage all and late stash lists ([ff54c47](https://github.com/darkanakin41/atelier-ai/commit/ff54c4781e4dd05c4f6755643a6aed68e7fe866e))

## [2.47.0](https://github.com/darkanakin41/atelier-ai/compare/v2.46.9...v2.47.0) (2026-12-23)

### Features

* **desktop:** keep the terminals of recent workspaces alive ([f5f8a7a](https://github.com/darkanakin41/atelier-ai/commit/f5f8a7a3a36593327e8dee493e9916ca26b94f5f)), closes [#31](https://github.com/darkanakin41/atelier-ai/issues/31)
* **palette:** find every live session by name, with its real status ([0317026](https://github.com/darkanakin41/atelier-ai/commit/0317026c12eaf6bf9c75eb394541f210066527ef)), closes [#43](https://github.com/darkanakin41/atelier-ai/issues/43)

### Bug Fixes

* **attention:** make one press of Enter do one thing in the queue ([8027a3a](https://github.com/darkanakin41/atelier-ai/commit/8027a3a5ab3fd5992feb404071b0bb453fb7c27d)), closes [#62](https://github.com/darkanakin41/atelier-ai/issues/62)
* **desktop:** keep review notes typed before load or right before quit ([357ee65](https://github.com/darkanakin41/atelier-ai/commit/357ee658dcdda3081e52fcf397489aaa7e202e53))
* **desktop:** keep review notes when the code under them changes ([36192d5](https://github.com/darkanakin41/atelier-ai/commit/36192d5288688299667798256a4e016dd8bcc1bb))
* **desktop:** keep saved review notes and count only reviewable files ([52a74e3](https://github.com/darkanakin41/atelier-ai/commit/52a74e3cf4af8f7beea9b94271b57e8f9b1aa432))
* **desktop:** keep the size of panes hidden by a fullscreen pane ([6ce0440](https://github.com/darkanakin41/atelier-ai/commit/6ce04401501fa54e275ba8445bd128cd3251c8b0))
* **desktop:** never move a review note to a look-alike line ([b02e9cd](https://github.com/darkanakin41/atelier-ai/commit/b02e9cd0e07496f00149ff1446a41a1c51eb1923))
* **desktop:** settle what a pane does once its workspace is left ([fb2e9f9](https://github.com/darkanakin41/atelier-ai/commit/fb2e9f9228cc71adb4582f0c7563009d15c0aa14))
* **desktop:** stop the header from flickering around 1200px wide ([645e9d2](https://github.com/darkanakin41/atelier-ai/commit/645e9d2e2e44a044b518e1391dd6a7c5e835a408))
* **palette:** find an unnamed session by its kind too ([c3b7ffa](https://github.com/darkanakin41/atelier-ai/commit/c3b7ffa6b469eac27385de7d3d2092c99f276bcd))
* **palette:** label unnamed sessions as their pane headers do ([19333a1](https://github.com/darkanakin41/atelier-ai/commit/19333a135cdf5f6cbb2ba97f7e5839ef7fa6c409)), closes [#43](https://github.com/darkanakin41/atelier-ai/issues/43)

### Documentation

* **changelog:** sync v2.46.9 [skip ci] ([3cfacb7](https://github.com/darkanakin41/atelier-ai/commit/3cfacb7d2e69feecc25ff0a9bc8e3e515c885215))

### Code Refactors

* **desktop:** read the live pane trees through one hook ([7b5417c](https://github.com/darkanakin41/atelier-ai/commit/7b5417ccfa3ce1eab3e0be607338e8ddd454feec))
* **desktop:** share the isRecord guard ([7c22652](https://github.com/darkanakin41/atelier-ai/commit/7c226524094e7ae3aa3dfb1dc415e36e2cdc31f0))

### Tests

* **e2e:** read the last session id without Array.at ([6756b6a](https://github.com/darkanakin41/atelier-ai/commit/6756b6a631d1c3679f456d7c9d050351a6550bf4))
* make the rust and browser suites pass on any machine ([d8972dd](https://github.com/darkanakin41/atelier-ai/commit/d8972dd43761dc77b616800405e640ac69130167))
* **palette:** cover live updates, the exited label and focus after a jump ([8f7622f](https://github.com/darkanakin41/atelier-ai/commit/8f7622f834f9c033ebfb0f502851aea51171906b)), closes [#43](https://github.com/darkanakin41/atelier-ai/issues/43)
* **ssh:** build unix exit statuses from the exit code ([750ac19](https://github.com/darkanakin41/atelier-ai/commit/750ac198e63b41c44f84dd1cb64f2622c0502144))

### CI/CD

* run the rust and browser tests on every pull request ([0c3329c](https://github.com/darkanakin41/atelier-ai/commit/0c3329c7ab8bc6b654c245bef0b14bc9106ce9de))

## [2.46.9](https://github.com/darkanakin41/atelier-ai/compare/v2.46.8...v2.46.9) (2026-12-23)

### Bug Fixes

* **desktop:** keep Alt+1..3 out of copy mode and let a held Tab pass ([c63e9e2](https://github.com/darkanakin41/atelier-ai/commit/c63e9e2854b7902b7c3e43bc47a91c41cf2a6b5c))
* **desktop:** keep held and copy-mode keys out of the terminal ([b4f1edd](https://github.com/darkanakin41/atelier-ai/commit/b4f1edd82c83dc58b4ce92f370d3ea6139bbfd17))
* **desktop:** spot held keys the same way wherever a key can answer ([ad6c610](https://github.com/darkanakin41/atelier-ai/commit/ad6c610d9367a3a9ba0ea816507b0b30a8d41e18))

### Documentation

* **changelog:** sync v2.46.8 [skip ci] ([4c16174](https://github.com/darkanakin41/atelier-ai/commit/4c1617467ac3c1fd5f31fd9b69cfae5dda716b09))

## [2.46.8](https://github.com/darkanakin41/atelier-ai/compare/v2.46.7...v2.46.8) (2026-12-23)

### Bug Fixes

* **attention:** act only on the request that is shown ([01829cc](https://github.com/darkanakin41/atelier-ai/commit/01829ccf797e4496ddf3bf7ccc65385f5c223199)), closes [#22](https://github.com/darkanakin41/atelier-ai/issues/22) [#25](https://github.com/darkanakin41/atelier-ai/issues/25)
* **attention:** answer only the prompt that was fully read and shown ([29350b7](https://github.com/darkanakin41/atelier-ai/commit/29350b7f63bd064fe5c874bac536565b11c42797)), closes [#22](https://github.com/darkanakin41/atelier-ai/issues/22) [#23](https://github.com/darkanakin41/atelier-ai/issues/23)
* **attention:** keep the queue selection on its session ([033fb1d](https://github.com/darkanakin41/atelier-ai/commit/033fb1dfbdcc01ed346ca49d5dccb45765a89f4a)), closes [#22](https://github.com/darkanakin41/atelier-ai/issues/22) [#23](https://github.com/darkanakin41/atelier-ai/issues/23)
* **attention:** keep the queue selection steady with a filter on ([24cc9e5](https://github.com/darkanakin41/atelier-ai/commit/24cc9e5701b6bf98e9611910067c22eaf990e6fc)), closes [#22](https://github.com/darkanakin41/atelier-ai/issues/22) [#23](https://github.com/darkanakin41/atelier-ai/issues/23)
* **attention:** let one press or click act on one request only ([699fc08](https://github.com/darkanakin41/atelier-ai/commit/699fc08572a73aa9eb2d78c38dd828bc5080a874)), closes [#22](https://github.com/darkanakin41/atelier-ai/issues/22) [#25](https://github.com/darkanakin41/atelier-ai/issues/25)
* **attention:** offer answers only for a prompt read in full ([b1d1ffc](https://github.com/darkanakin41/atelier-ai/commit/b1d1ffceb32e11b27f47c81a6fc8593db68ce463)), closes [#22](https://github.com/darkanakin41/atelier-ai/issues/22) [#23](https://github.com/darkanakin41/atelier-ai/issues/23)
* **confirm:** keep the keyboard inside confirm dialogs ([186301b](https://github.com/darkanakin41/atelier-ai/commit/186301b152da07905d571613fe05d90ff3aaa3e1)), closes [#21](https://github.com/darkanakin41/atelier-ai/issues/21)
* **desktop:** open files of an unknown type as plain text ([5c7adbf](https://github.com/darkanakin41/atelier-ai/commit/5c7adbfd0e1746a6eafb23b90a232fd4f0115784)), closes [#28](https://github.com/darkanakin41/atelier-ai/issues/28)
* **desktop:** return to the terminal on a second F6 ([5b990f0](https://github.com/darkanakin41/atelier-ai/commit/5b990f0c7c06a4b3ad622750f31f40c9ea5670c5)), closes [#29](https://github.com/darkanakin41/atelier-ai/issues/29)
* **desktop:** show the review panel in a narrow window ([fd13d0d](https://github.com/darkanakin41/atelier-ai/commit/fd13d0d2ddfe1c9d966ad7d481fbefdaa84d9c84)), closes [#29](https://github.com/darkanakin41/atelier-ai/issues/29)
* **desktop:** stop graph rows and usage chart labels from overlapping ([1cbe6cd](https://github.com/darkanakin41/atelier-ai/commit/1cbe6cdfc4d4729f57be858ddd3c162564bc0f19)), closes [#29](https://github.com/darkanakin41/atelier-ai/issues/29)
* **desktop:** stop the closed command palette from searching ([f66bcfe](https://github.com/darkanakin41/atelier-ai/commit/f66bcfeed790f8c71ab256c6db63874b5f47aa5f)), closes [#28](https://github.com/darkanakin41/atelier-ai/issues/28)
* **panes:** answer a permission prompt with alt+1 to 3 from the terminal ([8dda5ca](https://github.com/darkanakin41/atelier-ai/commit/8dda5ca3a0fc997312a9a0d6ecd9412d22e0ebc7)), closes [#25](https://github.com/darkanakin41/atelier-ai/issues/25)
* **panes:** ignore alt+1 to 3 on a prompt that cannot be answered ([36f7447](https://github.com/darkanakin41/atelier-ai/commit/36f7447442a0a08efb1901f523f845b226f508ea)), closes [#22](https://github.com/darkanakin41/atelier-ai/issues/22) [#25](https://github.com/darkanakin41/atelier-ai/issues/25)
* **preview:** normalize grabbed text before inserting it ([47e0241](https://github.com/darkanakin41/atelier-ai/commit/47e02418f7abde101ea2427a83a1e09e6f498311))
* **pty:** report xterm-256color, truecolor and atelier to sessions ([5f4d3db](https://github.com/darkanakin41/atelier-ai/commit/5f4d3db2b86f0fc5cb4a8e0e9fc1d13e73decb8f)), closes [#26](https://github.com/darkanakin41/atelier-ai/issues/26)
* **review:** send notes only to a named agent session ([6bb9110](https://github.com/darkanakin41/atelier-ai/commit/6bb91103e9861b33660adae84ecab289f473cccc)), closes [#24](https://github.com/darkanakin41/atelier-ai/issues/24)
* **send-to-agent:** always mark inserted text as a paste ([e0005ca](https://github.com/darkanakin41/atelier-ai/commit/e0005cafd8b9828a8b2104ed73b775fc7cd6b9d7)), closes [#24](https://github.com/darkanakin41/atelier-ai/issues/24)
* **send-to-agent:** insert text as one line, after reading the screen ([12ed3b8](https://github.com/darkanakin41/atelier-ai/commit/12ed3b880a7c9de6a26ca519f7561fdd85e5a513)), closes [#24](https://github.com/darkanakin41/atelier-ai/issues/24)
* **send-to-agent:** mark inserted text as a paste where the pane allows it ([d9ccf7a](https://github.com/darkanakin41/atelier-ai/commit/d9ccf7a4e274aae1999583754739a4f9d5777037)), closes [#24](https://github.com/darkanakin41/atelier-ai/issues/24)
* **status-hooks:** keep a settings file that cannot be parsed ([b72af73](https://github.com/darkanakin41/atelier-ai/commit/b72af73689ff8b94c88d09000df38a9eab6bb17a)), closes [#30](https://github.com/darkanakin41/atelier-ai/issues/30)
* **terminal:** always show the full host of a link ([fdc0d35](https://github.com/darkanakin41/atelier-ai/commit/fdc0d35eced85e844edc7d2fe48a29d535a42be9))
* **terminal:** check that an agent can take text when it is sent ([c985c3b](https://github.com/darkanakin41/atelier-ai/commit/c985c3be0c9d8f424c3be29256d0e197b1e044af)), closes [#24](https://github.com/darkanakin41/atelier-ai/issues/24)
* **terminal:** give terminal text a 4.5:1 contrast floor ([9f03cb6](https://github.com/darkanakin41/atelier-ai/commit/9f03cb6f488bf33f8b9f211d21fec4f85ccafb8d)), closes [#25](https://github.com/darkanakin41/atelier-ai/issues/25)
* **terminal:** keep small panes readable behind a size label ([55c816f](https://github.com/darkanakin41/atelier-ai/commit/55c816f8a453ad74f944cbeb50d7d6051630d436)), closes [#25](https://github.com/darkanakin41/atelier-ai/issues/25)
* **terminal:** open embedded links with ctrl+click and show their address ([a3d2c57](https://github.com/darkanakin41/atelier-ai/commit/a3d2c5733f22da7b64db2aab349808bdc2f32126)), closes [#25](https://github.com/darkanakin41/atelier-ai/issues/25)
* **watcher:** skip ignored folders and stop blocking the window ([052ff67](https://github.com/darkanakin41/atelier-ai/commit/052ff67b491c6c76b419dd93b17d8467ad2718c3)), closes [#27](https://github.com/darkanakin41/atelier-ai/issues/27)

### Documentation

* **changelog:** sync v2.46.7 [skip ci] ([4afa644](https://github.com/darkanakin41/atelier-ai/commit/4afa644a22b64fe07d5d5afe6cf8847af532fddc))

### Miscellaneous Chores

* merge fix/terminal-pane-fixes into the first batch ([e569315](https://github.com/darkanakin41/atelier-ai/commit/e56931542344205084bdbbcaf4f1cfcfe66dea82))

### Tests

* **attention:** cover a queue selection whose session leaves ([5b09883](https://github.com/darkanakin41/atelier-ai/commit/5b09883a63e708573cdba769b0fbcfe983b0399f))
* **attention:** cover link tooltips and output above a prompt ([462c27e](https://github.com/darkanakin41/atelier-ai/commit/462c27e785210cba38d2ba497ab00a242a7dc2a0))
* **connectors:** use a local folder that is absolute on windows ([94e8cff](https://github.com/darkanakin41/atelier-ai/commit/94e8cff2945256344117c666f957829434ad8748))
* **palette:** expect the terminal variables in a remote script ([647344b](https://github.com/darkanakin41/atelier-ai/commit/647344bda37b47ffd121a2d49b4554ce0b0f3a8f)), closes [#26](https://github.com/darkanakin41/atelier-ai/issues/26)
* **send-to-agent:** expect paste marks around grabbed text ([a0d3616](https://github.com/darkanakin41/atelier-ai/commit/a0d3616471fc785d25d6c95e2fc7b8cf7c010f74)), closes [#24](https://github.com/darkanakin41/atelier-ai/issues/24)
* **watcher,status-hooks:** cover setup races and remote settings edits ([b927ba0](https://github.com/darkanakin41/atelier-ai/commit/b927ba0bb1da5e4ad8aefe72a00202827469f7a9)), closes [#27](https://github.com/darkanakin41/atelier-ai/issues/27) [#30](https://github.com/darkanakin41/atelier-ai/issues/30)

## [2.46.7](https://github.com/darkanakin41/atelier-ai/compare/v2.46.6...v2.46.7) (2026-12-14)

### Documentation

* **changelog:** sync v2.46.6 [skip ci] ([7923e0a](https://github.com/darkanakin41/atelier-ai/commit/7923e0ae7b23504a11d4703c7eb0c8d61a08d90a))
* **specs:** mark [#17](https://github.com/darkanakin41/atelier-ai/issues/17) implemented and merged (PR [#20](https://github.com/darkanakin41/atelier-ai/issues/20)) ([c3a35f9](https://github.com/darkanakin41/atelier-ai/commit/c3a35f9a70cea3736422189bfbf47e2a4e4bbbcf))
* **specs:** record [#17](https://github.com/darkanakin41/atelier-ai/issues/17) review notes (tier C, parked on fix/reattach-replay-boundary) ([b7bc83e](https://github.com/darkanakin41/atelier-ai/commit/b7bc83e8cf44b53132fd878bb0c6bc7f0d3f83b4))

## [2.46.6](https://github.com/darkanakin41/atelier-ai/compare/v2.46.5...v2.46.6) (2026-12-14)

### Bug Fixes

* **desktop:** own the reattach replay/attach split point in Rust ([#17](https://github.com/darkanakin41/atelier-ai/issues/17)) ([62445c0](https://github.com/darkanakin41/atelier-ai/commit/62445c0470778d64cfa754f15e7203fd75d69e93))
* **desktop:** report a mark for a live session with no scrollback id ([#17](https://github.com/darkanakin41/atelier-ai/issues/17)) ([1cff18c](https://github.com/darkanakin41/atelier-ai/commit/1cff18cc9312d2389b594ccf2dcd588ba18e84e5))

### Documentation

* **changelog:** sync v2.46.5 [skip ci] ([e8cffea](https://github.com/darkanakin41/atelier-ai/commit/e8cffea57b516bfa709ea1c6e76d0347e5e4859a))
* **specs:** add [#17](https://github.com/darkanakin41/atelier-ai/issues/17) reattach replay-boundary spec, supersede [#16](https://github.com/darkanakin41/atelier-ai/issues/16) criterion 2 ([29ff734](https://github.com/darkanakin41/atelier-ai/commit/29ff734faec8c1e93ff401641e6217bc285b4fee))

## [2.46.5](https://github.com/darkanakin41/atelier-ai/compare/v2.46.4...v2.46.5) (2026-12-14)

### Bug Fixes

* **desktop:** stop the scrollback replay answering terminal queries into the PTY ([d5ab93d](https://github.com/darkanakin41/atelier-ai/commit/d5ab93ddb707d48272f6a59b01b14ddaa7aba66d))

### Documentation

* **changelog:** sync v2.46.4 [skip ci] ([e7d81f7](https://github.com/darkanakin41/atelier-ai/commit/e7d81f790714db0244f2de9d5e90d99c24dbc353))
* **specs:** mark [#16](https://github.com/darkanakin41/atelier-ai/issues/16) implemented and merged (PR [#19](https://github.com/darkanakin41/atelier-ai/issues/19)) ([4063ea2](https://github.com/darkanakin41/atelier-ai/commit/4063ea2ad477ca7e3cd9b7a1d024dbd2983967e2))

## [2.46.4](https://github.com/darkanakin41/atelier-ai/compare/v2.46.3...v2.46.4) (2026-12-14)

### Bug Fixes

* **desktop:** open remote sessions in the user's real login shell ([5511893](https://github.com/darkanakin41/atelier-ai/commit/5511893b4b7dacfb565d8d2b728daab2fc978258)), closes [#422](https://github.com/darkanakin41/atelier-ai/issues/422)

### Documentation

* **changelog:** sync v2.46.3 [skip ci] ([5693a48](https://github.com/darkanakin41/atelier-ai/commit/5693a485df616e72181f1b41142fc2b27bdbee99))
* **specs:** [#16](https://github.com/darkanakin41/atelier-ai/issues/16) parked-branch sha after rebase onto main ([e5928a4](https://github.com/darkanakin41/atelier-ai/commit/e5928a4823fc7011c8babc8b51cf8edfd9ee13f1))
* **specs:** add [#16](https://github.com/darkanakin41/atelier-ai/issues/16) terminal replay query-leak spec ([5d10fc1](https://github.com/darkanakin41/atelier-ai/commit/5d10fc18a73b408c84fc9df0c8650ddfc6f1efbb))
* **specs:** record [#16](https://github.com/darkanakin41/atelier-ai/issues/16) review notes (tier C, parked) ([1ad9f5d](https://github.com/darkanakin41/atelier-ai/commit/1ad9f5dd09c60afd2bc9ecd2bac9fea6683727b5))
* **specs:** revise [#16](https://github.com/darkanakin41/atelier-ai/issues/16) criterion 4 for the write-callback arity ([d46b170](https://github.com/darkanakin41/atelier-ai/commit/d46b1708df1c0e7ebae81cffa7c726feae3a2c96))

## [2.46.3](https://github.com/darkanakin41/atelier-ai/compare/v2.46.2...v2.46.3) (2026-12-09)

### Bug Fixes

* **desktop:** close the gate findings on masking gaps ([a78d16d](https://github.com/darkanakin41/atelier-ai/commit/a78d16dba5f2154cfd69fdae1ba46246869973ce)), closes [#12](https://github.com/darkanakin41/atelier-ai/issues/12)
* **desktop:** mask credential parts and keep short backed-up lines in restore output ([a00f0b7](https://github.com/darkanakin41/atelier-ai/commit/a00f0b7ad69c6b202d1861081cdfbc9297c62466)), closes [#12](https://github.com/darkanakin41/atelier-ai/issues/12)
* **desktop:** mask NAME=value after a header flag and URLs after a digit ([d9fc97b](https://github.com/darkanakin41/atelier-ai/commit/d9fc97b6abbfe0cf593aa835cdea8942330a162c)), closes [#12](https://github.com/darkanakin41/atelier-ai/issues/12)
* **desktop:** mask URLs and nameless headers the masker missed ([bcb5bee](https://github.com/darkanakin41/atelier-ai/commit/bcb5bee30ee6e6c3a3b3e8187c81e0d347d91435)), closes [#12](https://github.com/darkanakin41/atelier-ai/issues/12)
* **desktop:** read every argument rule after a header flag in args ([cd90d84](https://github.com/darkanakin41/atelier-ai/commit/cd90d8420ed904714442d1378a9ea9b805d306ad)), closes [#12](https://github.com/darkanakin41/atelier-ai/issues/12)

### Documentation

* **changelog:** sync v2.46.2 [skip ci] ([f91ed34](https://github.com/darkanakin41/atelier-ai/commit/f91ed343f9e0cd6dd1a75403b9d4b3eab3a598d2))

## [2.46.2](https://github.com/darkanakin41/atelier-ai/compare/v2.46.1...v2.46.2) (2026-12-09)

### Bug Fixes

* **desktop:** keep an agent session working while a background shell runs ([328f426](https://github.com/darkanakin41/atelier-ai/commit/328f426298b80ae3889f3637034f5c57884d7be3))

### Documentation

* **changelog:** sync v2.46.1 [skip ci] ([75b77f4](https://github.com/darkanakin41/atelier-ai/commit/75b77f4354534fcb3bf6c1e1adaaa73427f26089))

## [2.46.1](https://github.com/darkanakin41/atelier-ai/compare/v2.46.0...v2.46.1) (2026-12-09)

### Bug Fixes

* **desktop:** close the remaining command masking gaps ([598b3d0](https://github.com/darkanakin41/atelier-ai/commit/598b3d04474101583c7fe8b6386d158eb094511d))
* **desktop:** harden connector masking and restore edge cases ([8afdbfa](https://github.com/darkanakin41/atelier-ai/commit/8afdbfa567d90ea843f7b5cf0f064b9dea5db2d3)), closes [#10](https://github.com/darkanakin41/atelier-ai/issues/10)
* **desktop:** keep header masking fail-closed after a no-value flag ([36671cd](https://github.com/darkanakin41/atelier-ai/commit/36671cd7e2df0113d94640200e24e7c924e6719b))
* **desktop:** mask -sH headers and move masking to its own module ([237345e](https://github.com/darkanakin41/atelier-ai/commit/237345eab1ef0e9b77a8f2475e8cc662d99c3271))
* **desktop:** mask a command header whole when it has no header name ([a824f9e](https://github.com/darkanakin41/atelier-ai/commit/a824f9efe052fba36cb0bd81e74d8cbc36fd8e8d))
* **desktop:** mask a command's header value whatever its name ([eb16a72](https://github.com/darkanakin41/atelier-ai/commit/eb16a72d1e6d520346372ea0aa504e2c8f1a82d0))
* **desktop:** mask a credentialed URL after leading control characters ([fd43704](https://github.com/darkanakin41/atelier-ai/commit/fd4370405e3fc3d60256b5200aca4ed25d2ffe7a))
* **desktop:** mask a longer short credential before one it holds ([0111b25](https://github.com/darkanakin41/atelier-ai/commit/0111b25c324a962028a7b136f8f6df9d477dacf6))
* **desktop:** mask anything attached to -H in a command ([ea10c6b](https://github.com/darkanakin41/atelier-ai/commit/ea10c6b15255ed0e0c9e6dfa5f5f803cfdfd887f))
* **desktop:** mask nested-scheme URLs and fragment parameters ([aae4a40](https://github.com/darkanakin41/atelier-ai/commit/aae4a401c4df810485a4614b7501410757db88e3))
* **desktop:** mask restore output in one pass with one line rule ([da7febb](https://github.com/darkanakin41/atelier-ai/commit/da7febb30fc17f33bc9d6b26cdd3f447dc0cac5c))
* **desktop:** mask URL userinfo that holds a backslash ([a532b34](https://github.com/darkanakin41/atelier-ai/commit/a532b348e5acdcd1db599fd08f69fd873f4221ad))
* **desktop:** mask URLs inside an argument and Oracle thin logins ([60e16c3](https://github.com/darkanakin41/atelier-ai/commit/60e16c37b036bc15e0b33ec5886750c96da570f9))
* **desktop:** read $'...' and URLs as bash and URL parsers do ([9ddd1cd](https://github.com/darkanakin41/atelier-ai/commit/9ddd1cdc7e50f6daff717c18b5554718899e3f5e))
* **desktop:** read connector commands with a quote-aware splitter ([73787cb](https://github.com/darkanakin41/atelier-ai/commit/73787cb6d1d44e9864cee277e835095ded59a82f))

### Documentation

* **changelog:** sync v2.46.0 [skip ci] ([9ad47fb](https://github.com/darkanakin41/atelier-ai/commit/9ad47fb47b73c9f2ebead45c60aca81ab2731996))

## [2.46.0](https://github.com/darkanakin41/atelier-ai/compare/v2.45.1...v2.46.0) (2026-12-08)

### Features

* **desktop:** add connectors to profiles, drift and the machine detail ([0ac339f](https://github.com/darkanakin41/atelier-ai/commit/0ac339f024249268d2fbfb905488f7ec1f286fc4))
* **desktop:** add machine profiles, drift and the sync runner ([3bc63cc](https://github.com/darkanakin41/atelier-ai/commit/3bc63cc9cb3a0c3ed61053fe34aae014b85a1c66)), closes [#8](https://github.com/darkanakin41/atelier-ai/issues/8)
* **desktop:** add the profiles view, drift card and sync flow to machines ([49b4108](https://github.com/darkanakin41/atelier-ai/commit/49b4108d37871c982bdad579b472c81594b102dc))
* **desktop:** choose the agent per session ([3edce8d](https://github.com/darkanakin41/atelier-ai/commit/3edce8d9eef56b923bf281b8e2923e3dc6f8b573)), closes [#5](https://github.com/darkanakin41/atelier-ai/issues/5)
* **desktop:** define MCP connector catalog entries and install plans ([a831e2f](https://github.com/darkanakin41/atelier-ai/commit/a831e2ffd57cf2820559217faf8adaeae94ee82c))
* **desktop:** detect the agent clis installed on a machine ([93ce828](https://github.com/darkanakin41/atelier-ai/commit/93ce8284abaf52e0646153e6d7c6d64160a71e9e)), closes [#8](https://github.com/darkanakin41/atelier-ai/issues/8)
* **desktop:** hide empty projects from the sidebar ([4f1a37d](https://github.com/darkanakin41/atelier-ai/commit/4f1a37dedf96cfd25e5b34199fd3bb71fadf984d)), closes [#4](https://github.com/darkanakin41/atelier-ai/issues/4)
* **desktop:** read, install and remove user-scope MCP connectors ([9cf45ea](https://github.com/darkanakin41/atelier-ai/commit/9cf45eaa759661170e35a7fe5d67b3dbe54b4bf5))
* **desktop:** remove the run, config and skills tabs and the jetbrains action ([2f45392](https://github.com/darkanakin41/atelier-ai/commit/2f453920da25287f4b66e14005d4eb169b293f32)), closes [#3](https://github.com/darkanakin41/atelier-ai/issues/3)
* **desktop:** rework home into live and resume ([04c720b](https://github.com/darkanakin41/atelier-ai/commit/04c720bef60935fd07bdc5357a2618becfb8a016)), closes [#6](https://github.com/darkanakin41/atelier-ai/issues/6)
* **desktop:** rework machines into one list and detail screen ([9421f98](https://github.com/darkanakin41/atelier-ai/commit/9421f9826456f8b452baf04e4c82e1d801079131)), closes [#8](https://github.com/darkanakin41/atelier-ai/issues/8)
* **desktop:** run agent install and update steps from recipes ([5ba34ec](https://github.com/darkanakin41/atelier-ai/commit/5ba34ec25fb6c301155b2870042d26526bed88ee)), closes [#8](https://github.com/darkanakin41/atelier-ai/issues/8)

### Bug Fixes

* **desktop:** address the fourth pre-merge review ([a6109a9](https://github.com/darkanakin41/atelier-ai/commit/a6109a9cce0ec61221eedcefcbb104b945a38680))
* **desktop:** address the pre-merge review findings ([fc8915b](https://github.com/darkanakin41/atelier-ai/commit/fc8915ba3955e8b8fda0b7aa05845054dce26626))
* **desktop:** address the second pre-merge review ([5f90fdc](https://github.com/darkanakin41/atelier-ai/commit/5f90fdcc7aa29ef049b8622942a26a9b9d8d668e))
* **desktop:** address the third pre-merge review ([2db10af](https://github.com/darkanakin41/atelier-ai/commit/2db10af4f76f789d3b9ca40c4136145ac980a3d5))
* **desktop:** keep a session working while its subagent runs ([38c67ad](https://github.com/darkanakin41/atelier-ai/commit/38c67addb0b27e22b24040c5851555e005fa3d76)), closes [#9](https://github.com/darkanakin41/atelier-ai/issues/9)

### Documentation

* **changelog:** sync v2.45.1 [skip ci] ([2d534a4](https://github.com/darkanakin41/atelier-ai/commit/2d534a4ee3449e5ab15ff2f3bd2fe2b778438815))
* describe machine profiles, drift and the sync runner ([ba2dc24](https://github.com/darkanakin41/atelier-ai/commit/ba2dc24acdadc765e8f982734082f9c00fbe88b8)), closes [#8](https://github.com/darkanakin41/atelier-ai/issues/8)
* describe MCP connectors in machine profiles ([dbaf6ff](https://github.com/darkanakin41/atelier-ai/commit/dbaf6fff92c3fa44ed7d3d9aed02a58bb840aeb0)), closes [#7](https://github.com/darkanakin41/atelier-ai/issues/7)
* **design:** add the operator persona used for the design mockups ([d28f454](https://github.com/darkanakin41/atelier-ai/commit/d28f454acf3370e4548a9332fc1a55d043fed525))

### Code Refactors

* **desktop:** read each live session's own agent on home ([c51432b](https://github.com/darkanakin41/atelier-ai/commit/c51432b135d61e26b33a7c576165419a9180db9c))

### Tests

* **desktop:** pin restore output masking of a command credential ([a18a12b](https://github.com/darkanakin41/atelier-ai/commit/a18a12bba5e8bfca1d2774ec97a69cdaa822b383))

## [2.45.1](https://github.com/darkanakin41/atelier-ai/compare/v2.45.0...v2.45.1) (2026-12-07)

### Bug Fixes

* **desktop:** flush scrollback outside the async runtime before updating ([6a823f2](https://github.com/darkanakin41/atelier-ai/commit/6a823f2f68470c32a35e02f046150855a168a4a1))

### Documentation

* **changelog:** sync v2.45.0 [skip ci] ([531ccdf](https://github.com/darkanakin41/atelier-ai/commit/531ccdf2a556cf930144c9354359f4e1f36f5b4a))

## [2.45.0](https://github.com/darkanakin41/atelier-ai/compare/v2.44.0...v2.45.0) (2026-12-06)

### Features

* **desktop:** decide in place in the attention queue and escape the terminal ([3e7a0ee](https://github.com/darkanakin41/atelier-ai/commit/3e7a0ee27bd73602caba4391ec133aade9f5ff3f))
* **desktop:** deliberate shell, Home IA and richer status bar ([0d83f31](https://github.com/darkanakin41/atelier-ai/commit/0d83f310e71b4accdac9292665bfd7e3486f1d62))
* **desktop:** honest notification, usage and boot states ([95f34be](https://github.com/darkanakin41/atelier-ai/commit/95f34bee3e1bf5d851013c01c4d3a29629e220d1))
* **desktop:** resume opencode sessions across relaunches ([b46b8eb](https://github.com/darkanakin41/atelier-ai/commit/b46b8eb3fbe156470ce65f246f4ae7d3151d8c9c))
* **desktop:** review mode and shared panel headers ([e83800f](https://github.com/darkanakin41/atelier-ai/commit/e83800fe9e088edc3de303a143e0f0bf6b5b2ccf))
* **ui:** design foundation — type ramp, UI scale, light theme, targets ([9e0b4b5](https://github.com/darkanakin41/atelier-ai/commit/9e0b4b50f8640ca9baaee0cbce931b2cee9173c0)), closes [#eeedeb](https://github.com/darkanakin41/atelier-ai/issues/eeedeb)

### Bug Fixes

* **desktop:** launch opencode without the removed tui subcommand ([8bb124c](https://github.com/darkanakin41/atelier-ai/commit/8bb124c6b0e8a9a554958c62077196e61c68e5d4))
* **desktop:** use jsdom's localStorage in tests on node 25+ ([96b19ad](https://github.com/darkanakin41/atelier-ai/commit/96b19ad1503f87c9d84552a1cab9e16798a80691))
* **ui:** polish merged breadcrumb, queue rail and approval options ([7d8e45e](https://github.com/darkanakin41/atelier-ai/commit/7d8e45ee4931d010d9dbc30098624a2574f1c93c))

### Documentation

* **changelog:** sync v2.44.0 [skip ci] ([d4e7b4b](https://github.com/darkanakin41/atelier-ai/commit/d4e7b4bf7fc4d2a828552f084ba1ca7656e8fb8d))
* reflect merged shell, queue and state changes ([ab3dec3](https://github.com/darkanakin41/atelier-ai/commit/ab3dec3d565bf1ae01e1dc9b9cd3770c5ffe62ca))

### Tests

* **desktop:** give the diff tab tests a valid npm scripts payload ([650b205](https://github.com/darkanakin41/atelier-ai/commit/650b2052b5fc97f91fe26db028181e577e0ebb4f))
* **ui:** expect the short project trail to stay visible ([3ad8f5c](https://github.com/darkanakin41/atelier-ai/commit/3ad8f5c18aa9d72be6bdb503334bbf2a385e297e))

## [2.44.0](https://github.com/darkanakin41/atelier-ai/compare/v2.43.3...v2.44.0) (2026-12-06)

### Features

* **desktop:** accessible usage chart and diff skeleton ([a8aaa4b](https://github.com/darkanakin41/atelier-ai/commit/a8aaa4b9ed975d9be8478f312de18a6f5f128ab0))
* **desktop:** add Atelier Light theme and System theme option ([#532](https://github.com/darkanakin41/atelier-ai/issues/532)) ([d53f77c](https://github.com/darkanakin41/atelier-ai/commit/d53f77c4b3bfdf84873563fa73734c1acc812fa8))
* **desktop:** add attention queue and inline permission context ([e4774a3](https://github.com/darkanakin41/atelier-ai/commit/e4774a318e652c746ad911555babc5a62453ad64))
* **desktop:** add machine-scoped sidebar, session rows, project tabs and mission-control strip ([b94649a](https://github.com/darkanakin41/atelier-ai/commit/b94649acc9a9c25a4a3c735e737de23721ead041))
* **desktop:** add Machines view and bounded back stack ([4c6854e](https://github.com/darkanakin41/atelier-ai/commit/4c6854ee1cd39eac7de972f02aadb183fa7eccfd))
* **desktop:** attribute subagent usage to its parent session ([#543](https://github.com/darkanakin41/atelier-ai/issues/543)) ([1619d21](https://github.com/darkanakin41/atelier-ai/commit/1619d219cbca5d332e98ac6e916c50db973ed2e3))
* **desktop:** changed-file chip, command preview and unified new-workspace entry ([15be3cd](https://github.com/darkanakin41/atelier-ai/commit/15be3cd5304989cd5ac35054d4f49d2e9d1c1b30))
* **desktop:** check for signed updates and show what changed after one ([3662e11](https://github.com/darkanakin41/atelier-ai/commit/3662e111858afcf8f97e18fbf29d5de2b1e3df1b))
* **desktop:** command deck, review ergonomics and usage machine scope ([14e38f2](https://github.com/darkanakin41/atelier-ai/commit/14e38f2dda37fdf399acba79b60dd1d54ef056fb))
* **desktop:** finish phase 1b of the UX proposal ([734499f](https://github.com/darkanakin41/atelier-ai/commit/734499ff836068c0ac8d69a9c539c95d175e8a8a))
* **desktop:** first-run onboarding — agent check, tips, remote flow ([#530](https://github.com/darkanakin41/atelier-ai/issues/530)) ([bbdcadd](https://github.com/darkanakin41/atelier-ai/commit/bbdcadd43c63e8ffa7815fa2ffed97ecca9b17c4))
* **desktop:** line review comments, settings resets and usage polish ([3c77325](https://github.com/darkanakin41/atelier-ai/commit/3c773256a725c3a791387d8938609aad35f3916c))
* **desktop:** monthly usage budget meter ([5d8cebd](https://github.com/darkanakin41/atelier-ai/commit/5d8cebd10f193f60da1e30eb006a327b03735e4f))
* **desktop:** one-screen New workspace dialog and worktree launch actions ([#524](https://github.com/darkanakin41/atelier-ai/issues/524)) ([26a9946](https://github.com/darkanakin41/atelier-ai/commit/26a99468cc4cdd7ca9bd45bf669a6f8a269f3a3b))
* **desktop:** per-session stats chip and status-bar readout ([#529](https://github.com/darkanakin41/atelier-ai/issues/529)) ([e35f53e](https://github.com/darkanakin41/atelier-ai/commit/e35f53e143e3d127ec89d96ff57cee6436ccfc5d))
* **desktop:** polish project header, settings nav and mission-control machines ([1572102](https://github.com/darkanakin41/atelier-ai/commit/1572102769618d8cc8d8e746f954503f366a64aa))
* **desktop:** populate attention context and close the review loop ([905292e](https://github.com/darkanakin41/atelier-ai/commit/905292ed9e015631b47f4eaeaf51fc69324a2eba))
* **desktop:** recent activity and terminal file links ([e813022](https://github.com/darkanakin41/atelier-ai/commit/e813022af58ed816a5d814a8de3379ede1c92f96))
* **desktop:** remappable keymap and pane jump shortcuts ([0091c21](https://github.com/darkanakin41/atelier-ai/commit/0091c211830d260247761f30693bc2c27133948e))
* **desktop:** review notes and machine-scoped usage totals ([4e55208](https://github.com/darkanakin41/atelier-ai/commit/4e55208965157a2ebd873cc6950183657cb75159))
* **desktop:** run Claude accounts side by side via CLAUDE_CONFIG_DIR ([c0ea4fc](https://github.com/darkanakin41/atelier-ai/commit/c0ea4fcd5d5dc78c9ce2b16bf5d65683516f4fff))
* **desktop:** run local panes in the login shell on linux and macos ([89ab3b8](https://github.com/darkanakin41/atelier-ai/commit/89ab3b8ed836cdad8fb850964a63b31e0d3eb8f2))
* **desktop:** spinner, elapsed time and cancel on remote connect overlay ([#526](https://github.com/darkanakin41/atelier-ai/issues/526)) ([20b9024](https://github.com/darkanakin41/atelier-ai/commit/20b902460addb5eafc6e4d5248ae575378ef607d))
* **desktop:** SSH host test connection and identity file ([#531](https://github.com/darkanakin41/atelier-ai/issues/531)) ([5b5416c](https://github.com/darkanakin41/atelier-ai/commit/5b5416cb0405b52013e173657e980fab98d89e0b))
* **desktop:** terminal copy/paste, zoom, search and link ergonomics ([#519](https://github.com/darkanakin41/atelier-ai/issues/519)) ([5b307f3](https://github.com/darkanakin41/atelier-ai/commit/5b307f3527ba1b85a1f18b16f2f45bf9a5d5872d))
* **desktop:** workspace compare, hunk review, safe approvals and contrast hardening ([41422cd](https://github.com/darkanakin41/atelier-ai/commit/41422cde71753451649ef493bc4b60eb79b4ddfa))

### Bug Fixes

* **deps:** bump tauri-build to 2.8.0 for the new cargo build-dir layout ([69b0736](https://github.com/darkanakin41/atelier-ai/commit/69b0736b00dd346f36a8729484a58de2d894720b))
* **desktop:** build the updater tests without tauri's test feature ([4aac2d5](https://github.com/darkanakin41/atelier-ai/commit/4aac2d5c5f4fc8d7139597a33ba433dbf0299b1e))
* **desktop:** commit only the workspace folder's staged changes ([#542](https://github.com/darkanakin41/atelier-ai/issues/542)) ([496ffc2](https://github.com/darkanakin41/atelier-ai/commit/496ffc20c9c12c81300cb0765c71273c17a48e7e))
* **desktop:** copy the folder commit back into the index atomically ([#542](https://github.com/darkanakin41/atelier-ai/issues/542)) ([62b060d](https://github.com/darkanakin41/atelier-ai/commit/62b060dbedce9430b8cc522871eceedfb4e5f2a1))
* **desktop:** count each Claude message once in usage and session stats ([#538](https://github.com/darkanakin41/atelier-ai/issues/538)) ([36dd7ac](https://github.com/darkanakin41/atelier-ai/commit/36dd7ac13b05ad3940d2b85698ec71a46fc3cfd2))
* **desktop:** count messages shared across transcripts once in the usage ledger ([#541](https://github.com/darkanakin41/atelier-ai/issues/541)) ([1105fc4](https://github.com/darkanakin41/atelier-ai/commit/1105fc475bb0cd52c50d46607b180031133f74d8))
* **desktop:** finish attention queue handoff and context-menu hardening ([1038cb5](https://github.com/darkanakin41/atelier-ai/commit/1038cb59aff36ad019cc1cf1cae32165a5adde65))
* **desktop:** forms, disabled reasons, error states and copy pass ([#520](https://github.com/darkanakin41/atelier-ai/issues/520)) ([f83cb80](https://github.com/darkanakin41/atelier-ai/commit/f83cb808f57283e6b7a1aa99315f97dc316975d4))
* **desktop:** give every search field a visible, shared focus ring ([#521](https://github.com/darkanakin41/atelier-ai/issues/521)) ([2609b99](https://github.com/darkanakin41/atelier-ai/commit/2609b99ae753f93c96c35e0d3673b9a9691525ee))
* **desktop:** give the default crimson a deeper button fill ([#540](https://github.com/darkanakin41/atelier-ai/issues/540)) ([9594ef2](https://github.com/darkanakin41/atelier-ai/commit/9594ef2426336f0e3d09b79e19657e7eb509842f))
* **desktop:** handle non-GNU stat and stale writes in session stats ([#529](https://github.com/darkanakin41/atelier-ai/issues/529)) ([75b3b27](https://github.com/darkanakin41/atelier-ai/commit/75b3b277a13f21aedb5baf05308fa9c40f974e08))
* **desktop:** harden host-key parsing and imported-row UX ([#533](https://github.com/darkanakin41/atelier-ai/issues/533)) ([2744d91](https://github.com/darkanakin41/atelier-ai/commit/2744d9166ebe051ed88c637a2ea800ce23a2209d))
* **desktop:** harden remote discard and literal unstage ([#525](https://github.com/darkanakin41/atelier-ai/issues/525)) ([8465088](https://github.com/darkanakin41/atelier-ai/commit/8465088114125262ddbd40d28997a08a124283d7))
* **desktop:** integrate terminal search highlights with light theme ([24d3b00](https://github.com/darkanakin41/atelier-ai/commit/24d3b00b589da095ba06006d6d63aec211537fc4)), closes [#519](https://github.com/darkanakin41/atelier-ai/issues/519) [#532](https://github.com/darkanakin41/atelier-ai/issues/532)
* **desktop:** keep Ctrl+Alt+Arrow for pane focus ([#522](https://github.com/darkanakin41/atelier-ai/issues/522)) ([c4472af](https://github.com/darkanakin41/atelier-ai/commit/c4472af787c2aa72e424fd7ff65fcd1e839b306c))
* **desktop:** keep outside focus when the pane menu closes ([#523](https://github.com/darkanakin41/atelier-ai/issues/523)) ([21e589d](https://github.com/darkanakin41/atelier-ai/commit/21e589d55f61c61360301cd06b86752ad4763ff9))
* **desktop:** keep text-primary legible on lighter surfaces ([#540](https://github.com/darkanakin41/atelier-ai/issues/540)) ([15dbbfe](https://github.com/darkanakin41/atelier-ai/commit/15dbbfe17fe175576cef16f06ef03c318f290c7a))
* **desktop:** keep the real index in sync after a folder-only remote commit ([#542](https://github.com/darkanakin41/atelier-ai/issues/542)) ([5f4d57c](https://github.com/darkanakin41/atelier-ai/commit/5f4d57ce969ad003d5b0d7cb0c878c57bad5a2c1))
* **desktop:** key git status badges by folder-relative path in subfolder workspaces ([#535](https://github.com/darkanakin41/atelier-ai/issues/535)) ([0c8edd5](https://github.com/darkanakin41/atelier-ai/commit/0c8edd5e1c97e9e12ac311da7020bf71b739716f))
* **desktop:** lift Solarized Dark and Claude accents to 4.5:1 as text ([#539](https://github.com/darkanakin41/atelier-ai/issues/539)) ([add4095](https://github.com/darkanakin41/atelier-ai/commit/add4095fb636c1da257268091a0519d8266a48ed))
* **desktop:** link the full changelog with the GitHub file path ([161cc8d](https://github.com/darkanakin41/atelier-ai/commit/161cc8d0fd83e39ac9869471f714558e94580e7f))
* **desktop:** match the workspace folder literally in diff and Stage all ([#537](https://github.com/darkanakin41/atelier-ai/issues/537)) ([6a23c69](https://github.com/darkanakin41/atelier-ai/commit/6a23c694f27ef639c032754b4ac6af49dea17f27))
* **desktop:** navigation fixes from UX audit ([#518](https://github.com/darkanakin41/atelier-ai/issues/518)) ([b11ed36](https://github.com/darkanakin41/atelier-ai/commit/b11ed3652a66ba6ba14515242a90300608e75b7c)), closes [#411](https://github.com/darkanakin41/atelier-ai/issues/411)
* **desktop:** pass registered hostname/user/port to every ssh call ([#533](https://github.com/darkanakin41/atelier-ai/issues/533)) ([38f6ce6](https://github.com/darkanakin41/atelier-ai/commit/38f6ce626ff88f8451a35d56c881f3981f282945))
* **desktop:** raise informative text to the text-xs floor and fix low-contrast labels ([#521](https://github.com/darkanakin41/atelier-ai/issues/521)) ([12ef77e](https://github.com/darkanakin41/atelier-ai/commit/12ef77edebfc68f3470b2d85be90f164448b2e9d))
* **desktop:** reject control characters in discard paths ([#525](https://github.com/darkanakin41/atelier-ai/issues/525)) ([2ffa179](https://github.com/darkanakin41/atelier-ai/commit/2ffa1793cc21ab1ed316a7dd87198bbf40021379))
* **desktop:** reset review notes with the diff review scope ([c9b35f4](https://github.com/darkanakin41/atelier-ai/commit/c9b35f4f95b734086246d95e10a9ec5ead22bff4))
* **desktop:** resolve diff paths against the repo root, not the workspace folder ([#534](https://github.com/darkanakin41/atelier-ai/issues/534)) ([3df51da](https://github.com/darkanakin41/atelier-ai/commit/3df51daaa233e138b0b11986e96bf0bc3205f84d))
* **desktop:** resolve local blame paths from the repo root in subfolder workspaces ([#536](https://github.com/darkanakin41/atelier-ai/issues/536)) ([4d50ff5](https://github.com/darkanakin41/atelier-ai/commit/4d50ff594a2d0b9bc101bcfb0c4a540ed6e294e4))
* **desktop:** resolve worktree paths against the repo root ([#524](https://github.com/darkanakin41/atelier-ai/issues/524)) ([038a77b](https://github.com/darkanakin41/atelier-ai/commit/038a77b0ff9915d4ad307c31a611481b60477e00))
* **desktop:** responsive layout for narrow windows ([#526](https://github.com/darkanakin41/atelier-ai/issues/526)) ([a628e11](https://github.com/darkanakin41/atelier-ai/commit/a628e1116e64dc1c2b4ca300450633c289593586))
* **desktop:** restore Storybook and e2e health ([#527](https://github.com/darkanakin41/atelier-ai/issues/527)) ([907ac83](https://github.com/darkanakin41/atelier-ai/commit/907ac8392f49cfe53807be25c757b159b45021b5))
* **desktop:** review fixes for diff path mapping ([#534](https://github.com/darkanakin41/atelier-ai/issues/534)) ([af71050](https://github.com/darkanakin41/atelier-ai/commit/af71050c3ca9d1e237c42ed4c1fed7a7c3ae792f))
* **desktop:** review fixes for dropdown menus ([#523](https://github.com/darkanakin41/atelier-ai/issues/523)) ([d8c588e](https://github.com/darkanakin41/atelier-ai/commit/d8c588ee65cb4bdf5dee7cfea3a5471aeca8f6fb))
* **desktop:** review fixes for forms and copy ([#520](https://github.com/darkanakin41/atelier-ai/issues/520)) ([92f8b3a](https://github.com/darkanakin41/atelier-ai/commit/92f8b3a2066390ff3f0f78da1cfca2c9099fc5a3))
* **desktop:** review fixes for header merge and settings view ([#528](https://github.com/darkanakin41/atelier-ai/issues/528)) ([092137d](https://github.com/darkanakin41/atelier-ai/commit/092137d6cbab60274f7d76196dbdd3b0cf2414cb))
* **desktop:** review fixes for narrow layout ([#526](https://github.com/darkanakin41/atelier-ai/issues/526)) ([5c1cd59](https://github.com/darkanakin41/atelier-ai/commit/5c1cd59bfe86dd4b047e5e1b16e160abeb0948fa))
* **desktop:** review fixes for navigation ([#518](https://github.com/darkanakin41/atelier-ai/issues/518)) ([98a238c](https://github.com/darkanakin41/atelier-ai/commit/98a238c343d29138d378b6be3cfe6ca8d93e09d9))
* **desktop:** review fixes for new workspace dialog ([#524](https://github.com/darkanakin41/atelier-ai/issues/524)) ([eecdc86](https://github.com/darkanakin41/atelier-ai/commit/eecdc86d9ad92c64ad63f44ccd4cfbad784321e6))
* **desktop:** review fixes for onboarding ([#530](https://github.com/darkanakin41/atelier-ai/issues/530)) ([3a4a4b5](https://github.com/darkanakin41/atelier-ai/commit/3a4a4b58df4629ee0b2a81dac44d45c59114df2c))
* **desktop:** review fixes for session stats ([#529](https://github.com/darkanakin41/atelier-ai/issues/529)) ([60d6def](https://github.com/darkanakin41/atelier-ai/commit/60d6def91fdc5e41ad406367ea193b1086e3c65f))
* **desktop:** review fixes for shortcut registry ([#522](https://github.com/darkanakin41/atelier-ai/issues/522)) ([e135fb0](https://github.com/darkanakin41/atelier-ai/commit/e135fb0e45b2c462b480414fb63bcf1953ae6ca2))
* **desktop:** review fixes for side panel and discard safety ([#525](https://github.com/darkanakin41/atelier-ai/issues/525)) ([537fcec](https://github.com/darkanakin41/atelier-ai/commit/537fceca0b4a13d72eb2002964de14d44285e24c))
* **desktop:** review fixes for SSH connection test ([#531](https://github.com/darkanakin41/atelier-ai/issues/531)) ([d461f6b](https://github.com/darkanakin41/atelier-ai/commit/d461f6b1701dcb7c655d69170b37ea51c8530dd4))
* **desktop:** review fixes for SSH host fields ([#533](https://github.com/darkanakin41/atelier-ai/issues/533)) ([d98b177](https://github.com/darkanakin41/atelier-ai/commit/d98b1778bedd6178970e9d2168d0c0328109ea4e))
* **desktop:** review fixes for status semantics ([#517](https://github.com/darkanakin41/atelier-ai/issues/517)) ([f69abba](https://github.com/darkanakin41/atelier-ai/commit/f69abba9bf13302a4e3ece295dfbb394353274e6))
* **desktop:** review fixes for subagent usage attribution ([#543](https://github.com/darkanakin41/atelier-ai/issues/543)) ([66f5daf](https://github.com/darkanakin41/atelier-ai/commit/66f5daf53b3f1ac1ae9378f007a24d4f78463668))
* **desktop:** review fixes for terminal ergonomics ([#519](https://github.com/darkanakin41/atelier-ai/issues/519)) ([ac752b7](https://github.com/darkanakin41/atelier-ai/commit/ac752b7dfd1d276b5c9d1799070f597b19ecb7dd))
* **desktop:** scope the local diff and Stage all to the workspace folder ([#537](https://github.com/darkanakin41/atelier-ai/issues/537)) ([6f59f0e](https://github.com/darkanakin41/atelier-ai/commit/6f59f0e1d273cae5f0d5e39816c461a462d38a24))
* **desktop:** scope usage ledger assertions to the ledger table ([7a2072b](https://github.com/darkanakin41/atelier-ai/commit/7a2072be656b81bef4ea3ea68b8cbb91454a7319))
* **desktop:** stop climbing past the folder root in diffPathToFilePath ([#534](https://github.com/darkanakin41/atelier-ai/issues/534)) ([94b155b](https://github.com/darkanakin41/atelier-ai/commit/94b155b569681d6a458450230bfc9b54236eb5a7))
* **desktop:** tell xterm it is hosted on ConPTY so resizes keep history intact ([d2a7cb5](https://github.com/darkanakin41/atelier-ai/commit/d2a7cb5a00c29c18212f523d8f63360f9531a53e))
* **desktop:** un-nest focusables and fill in missing ARIA state ([#521](https://github.com/darkanakin41/atelier-ai/issues/521)) ([e667674](https://github.com/darkanakin41/atelier-ai/commit/e6676747252561b9a93f4c823312803836af6b02))
* **desktop:** unify status colours and trim needs-you indicators ([#517](https://github.com/darkanakin41/atelier-ai/issues/517)) ([d40348e](https://github.com/darkanakin41/atelier-ai/commit/d40348e3e9b1738903d7788f18e6a40ff1229703))

### Performance Improvements

* **desktop:** batch exact index lookups in the folder-only remote commit ([#542](https://github.com/darkanakin41/atelier-ai/issues/542)) ([e1887ea](https://github.com/darkanakin41/atelier-ai/commit/e1887ea8b0edd033857ed4ec1502fa09fa1c866b))

### Documentation

* **changelog:** sync v2.43.3 [skip ci] ([1725eb2](https://github.com/darkanakin41/atelier-ai/commit/1725eb2e97b00ee2814b304835d134068c1c1c47))
* **desktop:** note nullable stats version and forget guard ([#529](https://github.com/darkanakin41/atelier-ai/issues/529)) ([0fafbf3](https://github.com/darkanakin41/atelier-ai/commit/0fafbf39c8eb52bb598299415357db919fddcf6a))
* **desktop:** note which surfaces the accent contrast gate covers ([#539](https://github.com/darkanakin41/atelier-ai/issues/539)) ([74bbe67](https://github.com/darkanakin41/atelier-ai/commit/74bbe67f333518a4ccb925dcb8849070f127300b))
* move the planning to GitHub and remove the GitLab references ([bb4753c](https://github.com/darkanakin41/atelier-ai/commit/bb4753cf6a5207aa64c37e0a4543194123c2119f))

### Code Refactors

* **desktop:** add DropdownMenu primitive and adopt it for button menus ([#523](https://github.com/darkanakin41/atelier-ai/issues/523)) ([fb705e3](https://github.com/darkanakin41/atelier-ai/commit/fb705e3ef1eaeda08950fe3eb1f73625caff70b5))
* **desktop:** merge title and breadcrumb bars, make Settings a main view ([#528](https://github.com/darkanakin41/atelier-ai/issues/528)) ([321da66](https://github.com/darkanakin41/atelier-ai/commit/321da66f051c8befe2a0ca92d00ccdbe6d458607))
* **desktop:** remove chat session mode ([#515](https://github.com/darkanakin41/atelier-ai/issues/515)) ([024370d](https://github.com/darkanakin41/atelier-ai/commit/024370d3922e8159cfffe840b43f1dd5c6c3b88f))
* **desktop:** remove PermissionGate "Needs you" bar ([#516](https://github.com/darkanakin41/atelier-ai/issues/516)) ([fe352a3](https://github.com/darkanakin41/atelier-ai/commit/fe352a324707b4f6688f86ec585dea600834af0d))
* **desktop:** reuse fieldError for SSH test error ([#531](https://github.com/darkanakin41/atelier-ai/issues/531)) ([8716e16](https://github.com/darkanakin41/atelier-ai/commit/8716e164d4c29d4c7d8b8a945773103a976d3873))
* **desktop:** side panel cleanup ([#525](https://github.com/darkanakin41/atelier-ai/issues/525)) ([d32c469](https://github.com/darkanakin41/atelier-ai/commit/d32c469129027240f97c9e97e82d42750b7c5139))
* **desktop:** single keyboard shortcut registry ([#522](https://github.com/darkanakin41/atelier-ai/issues/522)) ([553f2ec](https://github.com/darkanakin41/atelier-ai/commit/553f2ec59f6844c1f743c56c45daac983196d833))
* **desktop:** tidy a11y pass after review ([#521](https://github.com/darkanakin41/atelier-ai/issues/521)) ([05123bf](https://github.com/darkanakin41/atelier-ai/commit/05123bf0f6b1eaa362f338d249e63d731eef33c9))
* **desktop:** tidy cross-file usage dedupe after review ([#541](https://github.com/darkanakin41/atelier-ai/issues/541)) ([18e9af7](https://github.com/darkanakin41/atelier-ai/commit/18e9af73d478794ce7dc8d0a9e71488bf94e4a39))
* **desktop:** tidy host-key parsing and ssh-config cache ([#533](https://github.com/darkanakin41/atelier-ai/issues/533)) ([c85b61b](https://github.com/darkanakin41/atelier-ai/commit/c85b61b0c59249e7b1182a45d186987e37e7d750))
* **desktop:** tidy new workspace dialog repo detection ([#524](https://github.com/darkanakin41/atelier-ai/issues/524)) ([382578c](https://github.com/darkanakin41/atelier-ai/commit/382578c0e0b690dd1d0a6296521dcc09eb2911b8))
* **desktop:** tidy shortcut registry edge cases ([#522](https://github.com/darkanakin41/atelier-ai/issues/522)) ([e55a695](https://github.com/darkanakin41/atelier-ai/commit/e55a6953a68308fa9a29a3f0a220a942581d0cdb))
* **desktop:** tidy subagent usage caches after review ([#543](https://github.com/darkanakin41/atelier-ai/issues/543)) ([6cd4985](https://github.com/darkanakin41/atelier-ai/commit/6cd4985472b8b9987f57472b496bb2956e11fd46))
* **desktop:** tidy subfolder diff scoping after review ([#537](https://github.com/darkanakin41/atelier-ai/issues/537)) ([7a687c6](https://github.com/darkanakin41/atelier-ai/commit/7a687c68bb23925ca14a3faeba7888b7a60481a1))
* **desktop:** tidy usage dedupe after review ([#538](https://github.com/darkanakin41/atelier-ai/issues/538)) ([b3c18c0](https://github.com/darkanakin41/atelier-ai/commit/b3c18c060d5b7512eec40b986d4e17e608c6868b))

### Tests

* **desktop:** build the expected chart date in the host locale ([0f5d90d](https://github.com/darkanakin41/atelier-ai/commit/0f5d90d59710f391f59be507ad2ef90a08041c45))
* **desktop:** cover remote discard guard and tighten repo path checks ([#525](https://github.com/darkanakin41/atelier-ai/issues/525)) ([c6fe7ad](https://github.com/darkanakin41/atelier-ai/commit/c6fe7ad137f800babd67e531f5a9275748abcf0c))
* **desktop:** drop stale send-to-agent e2e spec and its dead mock backend ([#527](https://github.com/darkanakin41/atelier-ai/issues/527)) ([e3b24f4](https://github.com/darkanakin41/atelier-ai/commit/e3b24f436e8beb6fb5997535ddccfd8cbf51d3fe))
* **desktop:** fix e2e selectors after integrating the UX overhaul ([18706b3](https://github.com/darkanakin41/atelier-ai/commit/18706b3e7c381a328b51a0577113e849ce1fadd8)), closes [#520](https://github.com/darkanakin41/atelier-ai/issues/520) [#530](https://github.com/darkanakin41/atelier-ai/issues/530)
* **desktop:** guard Atelier Light palette contrast ([#532](https://github.com/darkanakin41/atelier-ai/issues/532)) ([d2effd5](https://github.com/darkanakin41/atelier-ai/commit/d2effd55542a1aa0cc6322762e8ba0140084ec22))
* **desktop:** harden shortcut lookup and machine-row assertions ([63be249](https://github.com/darkanakin41/atelier-ai/commit/63be2495d57c04492d78a5521fe59504dc43f384))
* **desktop:** tighten contrast gates after review ([#540](https://github.com/darkanakin41/atelier-ai/issues/540)) ([cd4631c](https://github.com/darkanakin41/atelier-ai/commit/cd4631ce9e94b2c1e316d98527ed1a1dce8b919b))

### Build System

* add a makefile that runs the checks in a dev container ([104af4b](https://github.com/darkanakin41/atelier-ai/commit/104af4b8e2d473db0e9e51cde5f3288d090fbd3b))
* **docker:** pull the dev image bases from Docker Hub ([7346a24](https://github.com/darkanakin41/atelier-ai/commit/7346a24f02ac337cf8d5164be9c4827c3224ed45))
* license the project under Apache-2.0 and set the GitHub repository url ([d01fd68](https://github.com/darkanakin41/atelier-ai/commit/d01fd688110daee4fda297da115282741bab417c))

### CI/CD

* **github:** allow running the ci workflow by hand ([2a70f2f](https://github.com/darkanakin41/atelier-ai/commit/2a70f2f476c9b1346c59ed610360748e0371a9fc))
* **github:** move the ci workflow to github actions ([7050f91](https://github.com/darkanakin41/atelier-ai/commit/7050f91db569561938cec59ff8bb36bbf4aba654))
* put the Forgejo pipeline on main without releasing [skip ci] ([d815ed9](https://github.com/darkanakin41/atelier-ai/commit/d815ed99cae39c82f7d2bdecb403a02b572936a1))
* **release:** build signed bundles and publish latest.json ([accb529](https://github.com/darkanakin41/atelier-ai/commit/accb529dd5f2f1c2d19f647a67ab1f20f15bf8e6))
* run the pipeline on Forgejo Actions ([186d509](https://github.com/darkanakin41/atelier-ai/commit/186d50933e433450ce913b594667a5442055609c))

## [2.43.3](https://github.com/darkanakin41/atelier-ai/compare/v2.43.2...v2.43.3) (2026-09-11)

### Bug Fixes

* **desktop:** fix remote SSH ControlMaster leak ([d3e9fbf](https://github.com/darkanakin41/atelier-ai/commit/d3e9fbf633ed199425e57efcacdf660b8e1c9721))

### Documentation

* **changelog:** sync v2.43.2 [skip ci] ([9c5659d](https://github.com/darkanakin41/atelier-ai/commit/9c5659db9431d32c5f16d3b26356b4f75fa9f8ff))

## [2.43.2](https://github.com/darkanakin41/atelier-ai/compare/v2.43.1...v2.43.2) (2026-09-10)

### Bug Fixes

* **desktop:** hide session/worktree/PR-link bookkeeping events in chat mode ([ecb34be](https://github.com/darkanakin41/atelier-ai/commit/ecb34beed28ffbc5ed3e449c3be5ce973f224799))

### Documentation

* **changelog:** sync v2.43.1 [skip ci] ([f12bc5e](https://github.com/darkanakin41/atelier-ai/commit/f12bc5eed7cf18eda8dfa55c051727644e8dcc07))

## [2.43.1](https://github.com/darkanakin41/atelier-ai/compare/v2.43.0...v2.43.1) (2026-09-09)

### Bug Fixes

* **desktop:** chat-mode debug console + hidden event-type fixes ([0a78e10](https://github.com/darkanakin41/atelier-ai/commit/0a78e10b479d1111ad5a32b758ba0195af36b2b5))

### Documentation

* **changelog:** sync v2.43.0 [skip ci] ([0150ccc](https://github.com/darkanakin41/atelier-ai/commit/0150ccc9725c5df0b4575bdbd74c18dfb1414a83))

## [2.43.0](https://github.com/darkanakin41/atelier-ai/compare/v2.42.1...v2.43.0) (2026-09-09)

### Features

* **desktop:** Chat session mode — claude -p stream-json chat thread ([c2590da](https://github.com/darkanakin41/atelier-ai/commit/c2590da1c130dad2a98b1ffc87c617a1c516ce9f))

### Documentation

* **changelog:** sync v2.42.1 [skip ci] ([7a07ea0](https://github.com/darkanakin41/atelier-ai/commit/7a07ea01904214b68c13c9849dbc3f6ee4232705))

## [2.42.1](https://github.com/darkanakin41/atelier-ai/compare/v2.42.0...v2.42.1) (2026-09-09)

### Bug Fixes

* **desktop:** show the source plugin name in the skill list badge ([55441ff](https://github.com/darkanakin41/atelier-ai/commit/55441ffd8288c05f05fb4f6f1f91880617be9f59))

### Documentation

* **changelog:** sync v2.42.0 [skip ci] ([7038344](https://github.com/darkanakin41/atelier-ai/commit/7038344a3f70732b73d31c8ab8c43e18351db254))

## [2.42.0](https://github.com/darkanakin41/atelier-ai/compare/v2.41.34...v2.42.0) (2026-09-09)

### Features

* **desktop:** surface plugin-provided skills in skill discovery ([990f902](https://github.com/darkanakin41/atelier-ai/commit/990f902cc461a6a1524beaa4b1b1f6ce55a70546))

### Documentation

* **changelog:** sync v2.41.34 [skip ci] ([c44ef32](https://github.com/darkanakin41/atelier-ai/commit/c44ef32705c1c24cd7c7083c89d2214a0146295d))

## [2.41.34](https://github.com/darkanakin41/atelier-ai/compare/v2.41.33...v2.41.34) (2026-09-08)

### Bug Fixes

* **desktop:** enable react-hooks and jsx-a11y recommended lint rules ([bcfc30f](https://github.com/darkanakin41/atelier-ai/commit/bcfc30f2465221e472d4e06abc572d86aea18ae9))

### Documentation

* **changelog:** sync v2.41.33 [skip ci] ([8541d20](https://github.com/darkanakin41/atelier-ai/commit/8541d20605142c5f9f49ee1962aa519f627c308c))

## [2.41.33](https://github.com/darkanakin41/atelier-ai/compare/v2.41.32...v2.41.33) (2026-09-08)

### Documentation

* **changelog:** sync v2.41.32 [skip ci] ([3f147b4](https://github.com/darkanakin41/atelier-ai/commit/3f147b4eef594747da27f4bd60d5b96d08c180e0))

### Miscellaneous Chores

* **desktop:** lower vitest maxWorkers to reduce CI resource usage ([7a23612](https://github.com/darkanakin41/atelier-ai/commit/7a23612be970fabca7215fe372b41cd102ce9aff))

### CI/CD

* **desktop:** split unit:desktop into 8 shards to reduce per-shard memory ([574511b](https://github.com/darkanakin41/atelier-ai/commit/574511b5680d80cec6ae1042832ed65af4179de4))

## [2.41.32](https://github.com/darkanakin41/atelier-ai/compare/v2.41.31...v2.41.32) (2026-09-08)

### Bug Fixes

* **desktop:** distinguish explicit "no model" from inherit in launch options ([57fe8b0](https://github.com/darkanakin41/atelier-ai/commit/57fe8b0dca8a3958606648db1682584271a4c0a7))

### Documentation

* **changelog:** sync v2.41.31 [skip ci] ([b82a5c6](https://github.com/darkanakin41/atelier-ai/commit/b82a5c6a40b3ac053f81a55a87f35e39af970c8b))

## [2.41.31](https://github.com/darkanakin41/atelier-ai/compare/v2.41.30...v2.41.31) (2026-09-07)

### Bug Fixes

* **desktop:** surface a fallback-renderer indicator on terminal panes ([0f87b61](https://github.com/darkanakin41/atelier-ai/commit/0f87b6193a267140c3d3003384a40a05034bf925))

### Documentation

* **changelog:** sync v2.41.30 [skip ci] ([f10235b](https://github.com/darkanakin41/atelier-ai/commit/f10235b49dfa81832f809027cf648126358e9e5d))

## [2.41.30](https://github.com/darkanakin41/atelier-ai/compare/v2.41.29...v2.41.30) (2026-09-07)

### Bug Fixes

* **desktop:** keep transient error/option text visible without a timeout or hover ([8f6092a](https://github.com/darkanakin41/atelier-ai/commit/8f6092adb8d41fc2ead53625e94a3c02e922c9cc))

### Performance Improvements

* **watcher:** coalesce git-watch events and cache ignore decisions ([11a0e66](https://github.com/darkanakin41/atelier-ai/commit/11a0e6645ee479ee8462506b13245232292c475d))

### Documentation

* **changelog:** sync v2.41.29 [skip ci] ([ae8b95d](https://github.com/darkanakin41/atelier-ai/commit/ae8b95dbd01068e43bb4308958cc11aab98cac0c))

## [2.41.29](https://github.com/darkanakin41/atelier-ai/compare/v2.41.28...v2.41.29) (2026-09-07)

### Bug Fixes

* **desktop:** unify browser/preview terminology in user-facing copy ([0e73c73](https://github.com/darkanakin41/atelier-ai/commit/0e73c732ce18cd665c3f8a9518cc2d2d37eda812))

### Documentation

* **changelog:** sync v2.41.28 [skip ci] ([befd447](https://github.com/darkanakin41/atelier-ai/commit/befd44706deeec87e5f597995dc1d9ce849f01a8))

## [2.41.28](https://github.com/darkanakin41/atelier-ai/compare/v2.41.27...v2.41.28) (2026-09-07)

### Bug Fixes

* **desktop:** show Delete project disabled reason as visible text ([eb730bf](https://github.com/darkanakin41/atelier-ai/commit/eb730bf003a6e0cf093255e8db33d15b217613d3))

### Documentation

* **changelog:** sync v2.41.27 [skip ci] ([a016ce4](https://github.com/darkanakin41/atelier-ai/commit/a016ce44d5b866f414672051bd64df250c99a927))

## [2.41.27](https://github.com/darkanakin41/atelier-ai/compare/v2.41.26...v2.41.27) (2026-09-07)

### Bug Fixes

* **command-palette:** surface prefix mode legend and empty-state action ([3c1df6e](https://github.com/darkanakin41/atelier-ai/commit/3c1df6e564736dec1ec90c0034e57c6f1bf1a44f))

### Documentation

* **changelog:** sync v2.41.26 [skip ci] ([814314c](https://github.com/darkanakin41/atelier-ai/commit/814314cf2501229ce810e1fbeecae6c68eddc5c8))

## [2.41.26](https://github.com/darkanakin41/atelier-ai/compare/v2.41.25...v2.41.26) (2026-09-07)

### Bug Fixes

* **desktop:** promote split down to header level ([ef4834f](https://github.com/darkanakin41/atelier-ai/commit/ef4834f65418c048fbb958dbc4384b5320f979e1))

### Documentation

* **changelog:** sync v2.41.25 [skip ci] ([f1250c7](https://github.com/darkanakin41/atelier-ai/commit/f1250c703fbdc0cfd14288dfc7429dfe8b1c57dd))

## [2.41.25](https://github.com/darkanakin41/atelier-ai/compare/v2.41.24...v2.41.25) (2026-09-07)

### Bug Fixes

* **sidebar:** hide non-matching rows instead of dimming them ([3be819a](https://github.com/darkanakin41/atelier-ai/commit/3be819ac299efecd0343f8ba025a1bb49ee5c0b2))

### Documentation

* **changelog:** sync v2.41.24 [skip ci] ([b740a25](https://github.com/darkanakin41/atelier-ai/commit/b740a25bddbe9c7f99b6bc0622e1be5f6c36e97f))

## [2.41.24](https://github.com/darkanakin41/atelier-ai/compare/v2.41.23...v2.41.24) (2026-09-07)

### Bug Fixes

* **git-panel:** persist section collapse state per-workspace ([56fddaa](https://github.com/darkanakin41/atelier-ai/commit/56fddaa3d83bf8cd3b91592f2e4a91721733fc0b))

### Documentation

* **changelog:** sync v2.41.23 [skip ci] ([be6aa85](https://github.com/darkanakin41/atelier-ai/commit/be6aa85d06a2d471b0c55eb99d034d76599777ab))

## [2.41.23](https://github.com/darkanakin41/atelier-ai/compare/v2.41.22...v2.41.23) (2026-09-07)

### Bug Fixes

* **a11y:** relabel screen-reader toggle to its actual terminal-only scope ([cdcb99b](https://github.com/darkanakin41/atelier-ai/commit/cdcb99bfca1d9233a525d61affd4089e04332efa))

### Documentation

* **changelog:** sync v2.41.22 [skip ci] ([8476874](https://github.com/darkanakin41/atelier-ai/commit/8476874a599d9055fef0322cd3a7879d56284f4c))

## [2.41.22](https://github.com/darkanakin41/atelier-ai/compare/v2.41.21...v2.41.22) (2026-09-07)

### Bug Fixes

* **desktop:** explain why git affordances are absent on remote projects ([932c38c](https://github.com/darkanakin41/atelier-ai/commit/932c38c47a575707ee7f8daf3ab50c76dc53c312))
* **desktop:** show effective-value source for launch options ([370f20e](https://github.com/darkanakin41/atelier-ai/commit/370f20e195732b755ddef0b032bc335bc04fcf61))

### Documentation

* **changelog:** sync v2.41.21 [skip ci] ([da25dbd](https://github.com/darkanakin41/atelier-ai/commit/da25dbd4f3d9d93262ff991ade6fdae9dc8d1f02))

## [2.41.21](https://github.com/darkanakin41/atelier-ai/compare/v2.41.20...v2.41.21) (2026-09-07)

### Bug Fixes

* **desktop:** show loading state in Git panel instead of blank rectangle ([b1237f9](https://github.com/darkanakin41/atelier-ai/commit/b1237f9aece508cfdeb5eb9f991513b075984895))

### Documentation

* **changelog:** sync v2.41.20 [skip ci] ([44af1e4](https://github.com/darkanakin41/atelier-ai/commit/44af1e42ae7655bf775f3c686e0524dda25ca84f))

## [2.41.20](https://github.com/darkanakin41/atelier-ai/compare/v2.41.19...v2.41.20) (2026-09-07)

### Bug Fixes

* **dashboard:** stop drag-drop overlay advertising a failing drop ([006c7ea](https://github.com/darkanakin41/atelier-ai/commit/006c7ea66bdc658494cadb7eb5e5e3da2d053f37))

### Documentation

* **changelog:** sync v2.41.19 [skip ci] ([3ba4565](https://github.com/darkanakin41/atelier-ai/commit/3ba4565d622e4d498fdc203731cc5bc0c9e746d3))

## [2.41.19](https://github.com/darkanakin41/atelier-ai/compare/v2.41.18...v2.41.19) (2026-09-07)

### Bug Fixes

* **desktop:** surface no-agent-installed hint on first run ([4c94bd4](https://github.com/darkanakin41/atelier-ai/commit/4c94bd45e290ca45f7580809320acd1cc75add8d))

### Documentation

* **changelog:** sync v2.41.18 [skip ci] ([67a1c9c](https://github.com/darkanakin41/atelier-ai/commit/67a1c9c6eb49821586c0753bcfd7e3ef6b52395f))

## [2.41.18](https://github.com/darkanakin41/atelier-ai/compare/v2.41.17...v2.41.18) (2026-09-07)

### Bug Fixes

* **desktop:** anchor classifyScreen's working-chrome interrupt check ([f397834](https://github.com/darkanakin41/atelier-ai/commit/f397834286ec157785ccbec1ba67ec9ce311f521))
* **desktop:** mark Ctrl+V image paste as experimental in shortcuts modal ([a5f2245](https://github.com/darkanakin41/atelier-ai/commit/a5f224525dcae7e562d2f800c515759d224cc512))

### Documentation

* **changelog:** sync v2.41.17 [skip ci] ([226d426](https://github.com/darkanakin41/atelier-ai/commit/226d426475b73c331b6bcf09fe3d4728d3afcf25))

## [2.41.17](https://github.com/darkanakin41/atelier-ai/compare/v2.41.16...v2.41.17) (2026-09-07)

### Bug Fixes

* **desktop:** tear down pty/watcher/tracker when a session leaves an inactive workspace ([e09eb74](https://github.com/darkanakin41/atelier-ai/commit/e09eb745d9a1d3ff35df191de1bb43901e176228))

### Documentation

* **changelog:** sync v2.41.16 [skip ci] ([ea44a70](https://github.com/darkanakin41/atelier-ai/commit/ea44a70baffad8778f015542a00f4eb0a6246fc6))

## [2.41.16](https://github.com/darkanakin41/atelier-ai/compare/v2.41.15...v2.41.16) (2026-09-07)

### Bug Fixes

* **desktop:** restore missing pageTitle field in preview grab test fixture ([b2060c4](https://github.com/darkanakin41/atelier-ai/commit/b2060c456c8db008e2befd1a7fdda72b82dcf295))

### Documentation

* **changelog:** sync v2.41.15 [skip ci] ([60e4f01](https://github.com/darkanakin41/atelier-ai/commit/60e4f01351584aab616d21c8591779fe0526d3ed))

## [2.41.15](https://github.com/darkanakin41/atelier-ai/compare/v2.41.14...v2.41.15) (2026-09-07)

### Bug Fixes

* **security:** set a restrictive CSP and narrow the HTTP capability allowlist ([901ec28](https://github.com/darkanakin41/atelier-ai/commit/901ec28cd04200cb5a14aeaeab83e77e8d6d4439))

### Documentation

* **changelog:** sync v2.41.14 [skip ci] ([2e0f9f7](https://github.com/darkanakin41/atelier-ai/commit/2e0f9f7bb1f8c9cdf649582d48afeebe5246d4af))

## [2.41.14](https://github.com/darkanakin41/atelier-ai/compare/v2.41.13...v2.41.14) (2026-09-04)

### Performance Improvements

* **desktop:** merge remote status/shell poll threads into one per session ([a1e1682](https://github.com/darkanakin41/atelier-ai/commit/a1e16820d0adb96162f3da00fe1cd4fb3d994958))
* **scrollback:** buffer PTY scrollback writes instead of open/write/close per chunk ([6c9cfc0](https://github.com/darkanakin41/atelier-ai/commit/6c9cfc043ea03e095c154570f514a4de009c1c51))

### Documentation

* **changelog:** sync v2.41.13 [skip ci] ([57a0789](https://github.com/darkanakin41/atelier-ai/commit/57a07891da50ad04f1e0e88d23f1facc85f73fa3))

## [2.41.13](https://github.com/darkanakin41/atelier-ai/compare/v2.41.12...v2.41.13) (2026-09-04)

### Performance Improvements

* **process-tree:** batch background-shell polling into one shared System ([e807f70](https://github.com/darkanakin41/atelier-ai/commit/e807f70f751a89d71dd346b02b585ed20a81b4e5))

### Documentation

* **changelog:** sync v2.41.12 [skip ci] ([bea62a0](https://github.com/darkanakin41/atelier-ai/commit/bea62a0c9843c82bfc3e3ced38c32e0e0f3ed95b))

## [2.41.12](https://github.com/darkanakin41/atelier-ai/compare/v2.41.11...v2.41.12) (2026-09-04)

### Documentation

* **changelog:** sync v2.41.11 [skip ci] ([82f9c6c](https://github.com/darkanakin41/atelier-ai/commit/82f9c6c1f4fc401dd7a2e494cb8333ebefc97133))

### Code Refactors

* **desktop:** route remaining direct invoke() calls through lib/ wrappers ([171b0e1](https://github.com/darkanakin41/atelier-ai/commit/171b0e1b9448796d5c79c407d2a0d6f97dd032fd))

## [2.41.11](https://github.com/darkanakin41/atelier-ai/compare/v2.41.10...v2.41.11) (2026-09-04)

### Performance Improvements

* **desktop:** scope layout selectors so a status tick stops re-rendering every consumer ([1fe1dec](https://github.com/darkanakin41/atelier-ai/commit/1fe1dec19a490eac52c4f775f55a8964ae994be0))

### Documentation

* **changelog:** sync v2.41.10 [skip ci] ([55a21ec](https://github.com/darkanakin41/atelier-ai/commit/55a21ecd275d2e4ad91c5349483b6e624c5e3412))

## [2.41.10](https://github.com/darkanakin41/atelier-ai/compare/v2.41.9...v2.41.10) (2026-09-04)

### Performance Improvements

* **desktop:** pause PermissionGate polling for inactive panes, share one screen parse ([477cf6b](https://github.com/darkanakin41/atelier-ai/commit/477cf6b720ed6d19375127089a0102a108c034f2))
* **desktop:** share one screen-lines split across classifyScreen predicates ([af5760e](https://github.com/darkanakin41/atelier-ai/commit/af5760e135e70e602e7c9fb726de630792d76f1c))

### Documentation

* **changelog:** sync v2.41.9 [skip ci] ([c0d047a](https://github.com/darkanakin41/atelier-ai/commit/c0d047a8940dc6bdf02ecb5b4d5b6ec28b62fcf9))

## [2.41.9](https://github.com/darkanakin41/atelier-ai/compare/v2.41.8...v2.41.9) (2026-09-04)

### Documentation

* **changelog:** sync v2.41.8 [skip ci] ([e23b6e4](https://github.com/darkanakin41/atelier-ai/commit/e23b6e4ab362c4f3689220aa8f7e6c61c137e61a))

### Code Refactors

* **desktop:** split workspaces store into composable Zustand slices ([c2119bf](https://github.com/darkanakin41/atelier-ai/commit/c2119bfe972f8f42233d7a7fa05f71402a6042ba))

## [2.41.8](https://github.com/darkanakin41/atelier-ai/compare/v2.41.7...v2.41.8) (2026-09-04)

### Bug Fixes

* **desktop:** remove unused board-query modules, fix stale skills doc claim ([770250c](https://github.com/darkanakin41/atelier-ai/commit/770250cb7d2a7cf9b9015409a5c8fedeb98bbbf2))

### Documentation

* **changelog:** sync v2.41.7 [skip ci] ([ff0501b](https://github.com/darkanakin41/atelier-ai/commit/ff0501be542eb681cc2aa0330b1f0b76549dc7f1))

### Code Refactors

* **git-commands:** dedupe local/remote git commands behind a GitBackend trait ([4f06a1c](https://github.com/darkanakin41/atelier-ai/commit/4f06a1c96413714ac13e616f811427ab7f2e530e))

## [2.41.7](https://github.com/darkanakin41/atelier-ai/compare/v2.41.6...v2.41.7) (2026-09-04)

### Documentation

* **changelog:** sync v2.41.6 [skip ci] ([4015c67](https://github.com/darkanakin41/atelier-ai/commit/4015c671e5bf6f7ca045a5964ef83d8b6b75b060))

### Code Refactors

* **desktop:** split workspace_tools.rs into per-domain modules ([75e2ea7](https://github.com/darkanakin41/atelier-ai/commit/75e2ea75eb0413c57e033cab945237939d48d2c8))

## [2.41.6](https://github.com/darkanakin41/atelier-ai/compare/v2.41.5...v2.41.6) (2026-09-04)

### Bug Fixes

* **desktop:** isolate marked's shared singleton per concern ([91c271a](https://github.com/darkanakin41/atelier-ai/commit/91c271a232bf7286f53689d15c395fafa197f52f))

### Documentation

* **changelog:** sync v2.41.5 [skip ci] ([c4448a9](https://github.com/darkanakin41/atelier-ai/commit/c4448a900f19b2eb9a5f9e6b60617fa06e8da186))

## [2.41.5](https://github.com/darkanakin41/atelier-ai/compare/v2.41.4...v2.41.5) (2026-09-04)

### Bug Fixes

* **git:** propagate local git read errors instead of swallowing them ([f2d8c6a](https://github.com/darkanakin41/atelier-ai/commit/f2d8c6a0e7be1ddec5204fa52a6fecff2b537505))
* **usage:** show quota badge at ok level and follow active session's machine ([e54d91c](https://github.com/darkanakin41/atelier-ai/commit/e54d91c6482a757b125fd153f7eda3eb705a3c6a))

### Documentation

* **changelog:** sync v2.41.4 [skip ci] ([44e12d0](https://github.com/darkanakin41/atelier-ai/commit/44e12d0662633c2b03c20b8b15343ea2ca025784))

### CI/CD

* **desktop:** restore rust:check as a Windows cross-compile job ([7e6c95e](https://github.com/darkanakin41/atelier-ai/commit/7e6c95efd4fba8bcc1194b21cc4f1cb872585320))

## [2.41.4](https://github.com/darkanakin41/atelier-ai/compare/v2.41.3...v2.41.4) (2026-09-04)

### Documentation

* **changelog:** sync v2.41.3 [skip ci] ([6e13816](https://github.com/darkanakin41/atelier-ai/commit/6e13816323ece7739b032e8d5d9f8d0a55582567))
* remove stale backend setup instructions ([c5173fd](https://github.com/darkanakin41/atelier-ai/commit/c5173fdb95ba9ca703f16b27962e0ebf086545e8))

## [2.41.3](https://github.com/darkanakin41/atelier-ai/compare/v2.41.2...v2.41.3) (2026-09-03)

### Documentation

* **changelog:** sync v2.41.2 [skip ci] ([f70145c](https://github.com/darkanakin41/atelier-ai/commit/f70145cb0e85c5e70d6b8754c7b597ce5b79eb94))

## [2.41.2](https://github.com/darkanakin41/atelier-ai/compare/v2.41.1...v2.41.2) (2026-09-03)

### Documentation

* **changelog:** sync v2.41.1 [skip ci] ([d87293a](https://github.com/darkanakin41/atelier-ai/commit/d87293a9800a6eeb32dfa73c556acac24e8e6fef))

## [2.41.1](https://github.com/darkanakin41/atelier-ai/compare/v2.41.0...v2.41.1) (2026-09-03)

### Documentation

* **changelog:** sync v2.41.0 [skip ci] ([ad06160](https://github.com/darkanakin41/atelier-ai/commit/ad0616073b25804bad53a68ccf875fdd02c4b668))

## [2.41.0](https://github.com/darkanakin41/atelier-ai/compare/v2.40.7...v2.41.0) (2026-09-03)

### Features

* **git:** commit graph visualization ([3525193](https://github.com/darkanakin41/atelier-ai/commit/35251937cbbd0f85d06199c87eb0c054050d937f))

### Documentation

* **changelog:** sync v2.40.7 [skip ci] ([532a4d6](https://github.com/darkanakin41/atelier-ai/commit/532a4d694563a8a9eb2adfcbdc867070f07f2f63))

## [2.40.7](https://github.com/darkanakin41/atelier-ai/compare/v2.40.6...v2.40.7) (2026-09-03)

### Documentation

* **changelog:** sync v2.40.6 [skip ci] ([7b20fc6](https://github.com/darkanakin41/atelier-ai/commit/7b20fc6cad855e94ed007ad7d9286c058f7983b9))

## [2.40.6](https://github.com/darkanakin41/atelier-ai/compare/v2.40.5...v2.40.6) (2026-09-03)

### Documentation

* **changelog:** sync v2.40.5 [skip ci] ([bf2e202](https://github.com/darkanakin41/atelier-ai/commit/bf2e202b5c4d0b2abd602b186baf4f750cdc7eca))

## [2.40.5](https://github.com/darkanakin41/atelier-ai/compare/v2.40.4...v2.40.5) (2026-09-03)

### Documentation

* **changelog:** sync v2.40.4 [skip ci] ([94dbb3f](https://github.com/darkanakin41/atelier-ai/commit/94dbb3f06ddeb133e014afabc25b797bb6a57330))

## [2.40.4](https://github.com/darkanakin41/atelier-ai/compare/v2.40.3...v2.40.4) (2026-09-03)

### Documentation

* **changelog:** sync v2.40.3 [skip ci] ([41b07ab](https://github.com/darkanakin41/atelier-ai/commit/41b07ab02a955a5c28083e8bd522dda425af4c66))

## [2.40.3](https://github.com/darkanakin41/atelier-ai/compare/v2.40.2...v2.40.3) (2026-09-03)

### Documentation

* **changelog:** sync v2.40.2 [skip ci] ([d55fea5](https://github.com/darkanakin41/atelier-ai/commit/d55fea576a65924f62b35695626425b6b6436ffd))

## [2.40.2](https://github.com/darkanakin41/atelier-ai/compare/v2.40.1...v2.40.2) (2026-09-03)

### Documentation

* **changelog:** sync v2.40.1 [skip ci] ([6933663](https://github.com/darkanakin41/atelier-ai/commit/693366340663eebb3eb6a18bacea21a5e2d256a4))

## [2.40.1](https://github.com/darkanakin41/atelier-ai/compare/v2.40.0...v2.40.1) (2026-09-02)

### Bug Fixes

* **desktop:** move Git Panel to its own tab and fix scroll/collapse UX ([67281b8](https://github.com/darkanakin41/atelier-ai/commit/67281b8ecd6ec722c25dd83240bad551e9b04d57))

### Documentation

* **changelog:** sync v2.40.0 [skip ci] ([f5f5146](https://github.com/darkanakin41/atelier-ai/commit/f5f5146643bb52c69854bc1e9b406548eb51f1e7))

## [2.40.0](https://github.com/darkanakin41/atelier-ai/compare/v2.39.0...v2.40.0) (2026-09-02)

### Features

* **desktop:** GitRepoBadge opens its workspace and focuses the Git Panel ([19c8ae2](https://github.com/darkanakin41/atelier-ai/commit/19c8ae2f765f1bdf7692b7d7b8d3471431a63164))

### Documentation

* **changelog:** sync v2.39.0 [skip ci] ([33d3ef2](https://github.com/darkanakin41/atelier-ai/commit/33d3ef26ffbacebf5918418891af74fc060bb64d))

## [2.39.0](https://github.com/darkanakin41/atelier-ai/compare/v2.38.0...v2.39.0) (2026-09-02)

### Features

* **desktop:** add worktree list, create, and remove to the Git Panel ([b06ee05](https://github.com/darkanakin41/atelier-ai/commit/b06ee054812539d911d2076f7c6810585cb8bb96))
* **desktop:** auto-reload the file viewer when its file changes on disk ([5675a48](https://github.com/darkanakin41/atelier-ai/commit/5675a48610b94c534284816c16b33462c2c7d70d))

### Documentation

* **changelog:** sync v2.38.0 [skip ci] ([e0a08ea](https://github.com/darkanakin41/atelier-ai/commit/e0a08ead14c3095094c044e79386ffc4599f1049))

## [2.38.0](https://github.com/darkanakin41/atelier-ai/compare/v2.37.0...v2.38.0) (2026-09-02)

### Features

* **desktop:** add commit log + diff view to the Git Panel ([731c98b](https://github.com/darkanakin41/atelier-ai/commit/731c98b9079cac23c14cee5fdb2025e43a7f4674))

### Documentation

* **changelog:** sync v2.37.0 [skip ci] ([79a6166](https://github.com/darkanakin41/atelier-ai/commit/79a61668e621f7fa23aa86f19bca7afc9d14ed9f))

## [2.37.0](https://github.com/darkanakin41/atelier-ai/compare/v2.36.0...v2.37.0) (2026-09-02)

### Features

* **desktop:** add smart reorganize for workspace panes ([a54a477](https://github.com/darkanakin41/atelier-ai/commit/a54a477e24024dc147eec6dc3a5099923ea12b12))

### Documentation

* **changelog:** sync v2.36.0 [skip ci] ([2bab931](https://github.com/darkanakin41/atelier-ai/commit/2bab931f93e478bffd2fbfe4746c655d765d757a))

## [2.36.0](https://github.com/darkanakin41/atelier-ai/compare/v2.35.2...v2.36.0) (2026-09-02)

### Features

* **desktop:** add Git Panel scaffold to the workspace sidebar ([cfe420e](https://github.com/darkanakin41/atelier-ai/commit/cfe420e726c462f6f4065d0c3f02206a362cb741))

### Documentation

* **changelog:** sync v2.35.2 [skip ci] ([ebf8842](https://github.com/darkanakin41/atelier-ai/commit/ebf8842d6355efe8c2003da2851e030902b95763))

## [2.35.2](https://github.com/darkanakin41/atelier-ai/compare/v2.35.1...v2.35.2) (2026-09-01)

### Documentation

* **changelog:** sync v2.35.1 [skip ci] ([d8d43ef](https://github.com/darkanakin41/atelier-ai/commit/d8d43ef1f2e63591bdbbfb0854b4ca0629957559))

### Code Refactors

* **desktop:** collapse applyStatusEvent's trailing callbacks into an options object ([97dc048](https://github.com/darkanakin41/atelier-ai/commit/97dc048dd751263510a1e76f99103751c2b8b700))

## [2.35.1](https://github.com/darkanakin41/atelier-ai/compare/v2.35.0...v2.35.1) (2026-09-01)

### Documentation

* **changelog:** sync v2.35.0 [skip ci] ([ba53892](https://github.com/darkanakin41/atelier-ai/commit/ba53892682d20996565adb2b9c3d7086950addf1))
* **desktop:** document backgroundActivity/scheduled detection in architecture.md ([17e6f52](https://github.com/darkanakin41/atelier-ai/commit/17e6f52a71784bc8ef63a744e58da077bef081c3))

## [2.35.0](https://github.com/darkanakin41/atelier-ai/compare/v2.34.0...v2.35.0) (2026-09-01)

### Features

* **desktop:** design and implement the layered status badge ([afcd7ca](https://github.com/darkanakin41/atelier-ai/commit/afcd7cae8755e575fdb529a0c6f737dbab115700))

### Documentation

* **changelog:** sync v2.34.0 [skip ci] ([354a784](https://github.com/darkanakin41/atelier-ai/commit/354a784fd9ac74a99b123165d80a28de11662a5e))

## [2.34.0](https://github.com/darkanakin41/atelier-ai/compare/v2.33.0...v2.34.0) (2026-09-01)

### Features

* **desktop:** add scheduled/armed indicator sourced from ScheduleWakeup hooks ([c29d4af](https://github.com/darkanakin41/atelier-ai/commit/c29d4af385ae78ebad09814c9c2ffc9ba8301f4a))

### Bug Fixes

* **desktop:** stop guessing PATH on a remote agent's immediate exit ([c960b13](https://github.com/darkanakin41/atelier-ai/commit/c960b1355e26935d40ccd989dd32463cd51fd49d))

### Documentation

* **changelog:** sync v2.33.0 [skip ci] ([bf486b2](https://github.com/darkanakin41/atelier-ai/commit/bf486b26e8d2a28dd7674cc64f230ccb98b17361))

## [2.33.0](https://github.com/darkanakin41/atelier-ai/compare/v2.32.1...v2.33.0) (2026-09-01)

### Features

* **desktop:** wire artifact-watch active-subscription state into backgroundActivity ([8a70718](https://github.com/darkanakin41/atelier-ai/commit/8a70718857f8b24b72fa6b513b3d8614823bb8a9))

### Bug Fixes

* **desktop:** stop a failed remote cd from launching the agent anyway ([814ed4e](https://github.com/darkanakin41/atelier-ai/commit/814ed4e4ab493d462d4038c19e1ac8e60e7cb584))

### Documentation

* **changelog:** sync v2.32.1 [skip ci] ([06b8ca2](https://github.com/darkanakin41/atelier-ai/commit/06b8ca290be49205cc5c72b0f99bb3957d0117c2))

## [2.32.1](https://github.com/darkanakin41/atelier-ai/compare/v2.32.0...v2.32.1) (2026-09-01)

### Bug Fixes

* **desktop:** stop echoing remote setup script, show a starting indicator ([dadddac](https://github.com/darkanakin41/atelier-ai/commit/dadddac73499abbce19d8ee17f22439c4bf2932c))

### Documentation

* **changelog:** sync v2.32.0 [skip ci] ([a923c5e](https://github.com/darkanakin41/atelier-ai/commit/a923c5e597b33f9ca5ea3a4f3d6975cddd2d34c4))

## [2.32.0](https://github.com/darkanakin41/atelier-ai/compare/v2.31.0...v2.32.0) (2026-09-01)

### Features

* **desktop:** wire Monitor tool active-subscription state into backgroundActivity ([ab48695](https://github.com/darkanakin41/atelier-ai/commit/ab48695df0461486732e5fcda34dc21d8741834c))

### Documentation

* **changelog:** sync v2.31.0 [skip ci] ([655219b](https://github.com/darkanakin41/atelier-ai/commit/655219b8c808c086faf0457d909c87f36bd3d0ba))

## [2.31.0](https://github.com/darkanakin41/atelier-ai/compare/v2.30.1...v2.31.0) (2026-09-01)

### Features

* **desktop:** wire Workflow tool lifecycle into backgroundActivity ([a4a0557](https://github.com/darkanakin41/atelier-ai/commit/a4a05577f3657d11b2a3383ad7422228d2001466))

### Documentation

* **changelog:** sync v2.30.1 [skip ci] ([7d4d9c3](https://github.com/darkanakin41/atelier-ai/commit/7d4d9c359810ae1cd4b6b51d9a5770a7deaa642e))

## [2.30.1](https://github.com/darkanakin41/atelier-ai/compare/v2.30.0...v2.30.1) (2026-08-31)

### Bug Fixes

* **desktop:** re-pin the terminal viewport to bottom when a pane enters 'blocked' ([401e406](https://github.com/darkanakin41/atelier-ai/commit/401e4067c0a2691edbe38942c91c03cc735a467d))
* **desktop:** scope hasClaudeBlockedPrompt's phrase checks to live trailing text ([a099992](https://github.com/darkanakin41/atelier-ai/commit/a0999929a6385f9aaf92a89aa790a274b8de1dbf))

### Documentation

* **changelog:** sync v2.30.0 [skip ci] ([a4864d5](https://github.com/darkanakin41/atelier-ai/commit/a4864d5bed8f19767501152b8305b3c8fd97544f))

## [2.30.0](https://github.com/darkanakin41/atelier-ai/compare/v2.29.0...v2.30.0) (2026-08-31)

### Features

* **desktop:** detect remote background shells over SSH ControlMaster ([8b8f4a6](https://github.com/darkanakin41/atelier-ai/commit/8b8f4a63caf9a26798e6222945807086fdbc63a6))

### Bug Fixes

* **desktop:** surface the likely question text when PermissionGate can't parse options ([610e1ec](https://github.com/darkanakin41/atelier-ai/commit/610e1ec41a6ca7ca596ad3fb53543aff8e1a09bf))

### Documentation

* **changelog:** sync v2.29.0 [skip ci] ([e199872](https://github.com/darkanakin41/atelier-ai/commit/e1998722897acdca56baaa5f8c9cd33fb46640b5))

## [2.29.0](https://github.com/darkanakin41/atelier-ai/compare/v2.28.0...v2.29.0) (2026-08-31)

### Features

* **desktop:** promote classifyScreen to an always-on status backstop ([c2e26ad](https://github.com/darkanakin41/atelier-ai/commit/c2e26add3e0be1f3d776c70d3ab191e46f3e0529))

### Documentation

* **changelog:** sync v2.28.0 [skip ci] ([3aa8659](https://github.com/darkanakin41/atelier-ai/commit/3aa86592ad3fa444a952dd4606bcfd8bd9582995))

## [2.28.0](https://github.com/darkanakin41/atelier-ai/compare/v2.27.0...v2.28.0) (2026-08-31)

### Features

* **desktop:** detect local background shells via ppid-chain enumeration ([3b49e51](https://github.com/darkanakin41/atelier-ai/commit/3b49e512e80cda5fb2ee223fec21a261059e0e99))

### Documentation

* **changelog:** sync v2.27.0 [skip ci] ([5811f83](https://github.com/darkanakin41/atelier-ai/commit/5811f8355c5807086cd38787c091e646fe8a3f21))

## [2.27.0](https://github.com/darkanakin41/atelier-ai/compare/v2.26.0...v2.27.0) (2026-08-31)

### Features

* **desktop:** add BackgroundSource type and backgroundActivity list ([5d85330](https://github.com/darkanakin41/atelier-ai/commit/5d85330ddce618f83354295a8789e5cb72fd107e))

### Documentation

* **changelog:** sync v2.26.0 [skip ci] ([7cd330b](https://github.com/darkanakin41/atelier-ai/commit/7cd330b0d8c301cfa9943f5f9a43b5ee31575326))

## [2.26.0](https://github.com/darkanakin41/atelier-ai/compare/v2.25.0...v2.26.0) (2026-08-31)

### Features

* **desktop:** debounce the done status transition to kill badge flicker ([98f3433](https://github.com/darkanakin41/atelier-ai/commit/98f3433ed5efca8b55e79e627a0893ecd5e89125))

### Documentation

* **changelog:** sync v2.25.0 [skip ci] ([aebf0a3](https://github.com/darkanakin41/atelier-ai/commit/aebf0a32480e8a7fddacb3e36b4df996e4547926))

## [2.25.0](https://github.com/darkanakin41/atelier-ai/compare/v2.24.0...v2.25.0) (2026-08-31)

### Features

* **desktop:** block done status while a dispatched subagent is running ([7d38a6f](https://github.com/darkanakin41/atelier-ai/commit/7d38a6fcebba3c1d7f38f5673e461b5b0a4d8f72))

### Documentation

* **changelog:** sync v2.24.0 [skip ci] ([a876de2](https://github.com/darkanakin41/atelier-ai/commit/a876de2e48a1a3ee9df717297a8ac7d8db9f247b))

## [2.24.0](https://github.com/darkanakin41/atelier-ai/compare/v2.23.7...v2.24.0) (2026-08-31)

### Features

* **desktop:** wire SubagentStop hook and log subagent start/stop events ([d306e3e](https://github.com/darkanakin41/atelier-ai/commit/d306e3e1133b0344d9883c293389e4d02ed800a1))

### Documentation

* **changelog:** sync v2.23.7 [skip ci] ([a25537e](https://github.com/darkanakin41/atelier-ai/commit/a25537e9d9d1f2399d0517c3dd47b0ba1fc1ab06))

## [2.23.7](https://github.com/darkanakin41/atelier-ai/compare/v2.23.6...v2.23.7) (2026-08-31)

### Bug Fixes

* **desktop:** make font-mono mean machine data, not decoration ([6c4758e](https://github.com/darkanakin41/atelier-ai/commit/6c4758e1498d6fe926cfd9fe0c9eb78c22d82ed0))

### Documentation

* **changelog:** sync v2.23.6 [skip ci] ([736fd25](https://github.com/darkanakin41/atelier-ai/commit/736fd253667017295615cbc9c58a0e2bdf7863dc))

## [2.23.6](https://github.com/darkanakin41/atelier-ai/compare/v2.23.5...v2.23.6) (2026-08-31)

### Bug Fixes

* **desktop:** harden remote env-var delivery (stdin, fresh rebuild, validation) ([4df0b49](https://github.com/darkanakin41/atelier-ai/commit/4df0b49d11c30dff6ce4c45ed5cbf89111b9b21e))

### Documentation

* **changelog:** sync v2.23.5 [skip ci] ([264b367](https://github.com/darkanakin41/atelier-ai/commit/264b3673238a6a5fd90c7d8e9e7a4a8dfa569c17))

## [2.23.5](https://github.com/darkanakin41/atelier-ai/compare/v2.23.4...v2.23.5) (2026-08-31)

### Bug Fixes

* **desktop:** bound CodeViewer search deadline, surface timeout/failure ([7176ca8](https://github.com/darkanakin41/atelier-ai/commit/7176ca855f31741cc2de69ce5b285355c0db3a68))

### Documentation

* **changelog:** sync v2.23.4 [skip ci] ([09cf8f9](https://github.com/darkanakin41/atelier-ai/commit/09cf8f9988feffc1fd008079f9a5ee5e4b6da78d))

## [2.23.4](https://github.com/darkanakin41/atelier-ai/compare/v2.23.3...v2.23.4) (2026-08-31)

### Documentation

* **changelog:** sync v2.23.3 [skip ci] ([3642ded](https://github.com/darkanakin41/atelier-ai/commit/3642dedf7653faca599f5561a1787d6c7a6c997a))

### Tests

* make worker-deadline test deterministic under CI load ([ff3e40a](https://github.com/darkanakin41/atelier-ai/commit/ff3e40a830a73b6bee466a192d26ace31f9a1fc1))

## [2.23.3](https://github.com/darkanakin41/atelier-ai/compare/v2.23.2...v2.23.3) (2026-08-31)

### Documentation

* **changelog:** sync v2.23.2 [skip ci] ([a910636](https://github.com/darkanakin41/atelier-ai/commit/a9106361c302f638c1178115d4b3e4dadf13f6c4))
* fix stale Atomic Design examples in CLAUDE.md ([cd96569](https://github.com/darkanakin41/atelier-ai/commit/cd96569059bc82272e9304f4883680564ce8afe0))

## [2.23.2](https://github.com/darkanakin41/atelier-ai/compare/v2.23.1...v2.23.2) (2026-08-28)

### Bug Fixes

* **desktop:** consolidate boardLabelClass into the Eyebrow atom ([f98324c](https://github.com/darkanakin41/atelier-ai/commit/f98324c0a9964b729329ba0d848d7c3daa84bfa7))
* **desktop:** use the field tone for field labels, not the card-header tone ([0b0c05c](https://github.com/darkanakin41/atelier-ai/commit/0b0c05c387be7745a706c48f7738c8b0daedba95))

### Documentation

* **changelog:** sync v2.23.1 [skip ci] ([4214e86](https://github.com/darkanakin41/atelier-ai/commit/4214e866a51fc91ba1b016b9f7b378497657a68a))

## [2.23.1](https://github.com/darkanakin41/atelier-ai/compare/v2.23.0...v2.23.1) (2026-08-28)

### Bug Fixes

* **desktop:** quantize generated hues to 12 OKLCH values ([d2fb794](https://github.com/darkanakin41/atelier-ai/commit/d2fb794bf50c85840bdbbc8225d998a23909903d))

### Documentation

* **changelog:** sync v2.23.0 [skip ci] ([0d5e2d7](https://github.com/darkanakin41/atelier-ai/commit/0d5e2d7e5e1369373b269be71b1fd92b33053835))

## [2.23.0](https://github.com/darkanakin41/atelier-ai/compare/v2.22.1...v2.23.0) (2026-08-28)

### Features

* **desktop:** ship only the recent changelog via a build-time slice ([70a9609](https://github.com/darkanakin41/atelier-ai/commit/70a96091378a653a12984af0a816cc622571a7d2))

### Documentation

* **changelog:** sync v2.22.1 [skip ci] ([caac2a8](https://github.com/darkanakin41/atelier-ai/commit/caac2a88397b394a41b571808b8d56155284c7c4))

## [2.22.1](https://github.com/darkanakin41/atelier-ai/compare/v2.22.0...v2.22.1) (2026-08-28)

### Bug Fixes

* **desktop:** derive syntax/prose tokens from the selected theme ([66ae7ce](https://github.com/darkanakin41/atelier-ai/commit/66ae7ceb9cd1e241d42ecb91d0ec9963a1259a4a))

### Documentation

* **changelog:** sync v2.22.0 [skip ci] ([024496c](https://github.com/darkanakin41/atelier-ai/commit/024496cd0a0236e38437a5d463112de3d794caa1))

## [2.22.0](https://github.com/darkanakin41/atelier-ai/compare/v2.21.4...v2.22.0) (2026-08-28)

### Features

* **desktop:** add diagnostics block to the About tab ([aa0ac6c](https://github.com/darkanakin41/atelier-ai/commit/aa0ac6c4051a2fc3cff3eabe9be314e02e5f7171))

### Documentation

* **changelog:** sync v2.21.4 [skip ci] ([beea837](https://github.com/darkanakin41/atelier-ai/commit/beea8377d76e73fecfe795ef62668b74431bbe71))

## [2.21.4](https://github.com/darkanakin41/atelier-ai/compare/v2.21.3...v2.21.4) (2026-08-28)

### Bug Fixes

* **desktop:** show the actual error message inline instead of hiding it in a tooltip ([eb0beb8](https://github.com/darkanakin41/atelier-ai/commit/eb0beb82eb6a07fb2db7e97e68e4abb7a1f86841))

### Documentation

* **changelog:** sync v2.21.3 [skip ci] ([bf931f5](https://github.com/darkanakin41/atelier-ai/commit/bf931f592d34d6d7e6bf63ed1a25ca3221f5a3c5))
* **claude:** correct CLAUDE.md's stale atoms examples ([5cb47c3](https://github.com/darkanakin41/atelier-ai/commit/5cb47c3f8a2ba9bb5b5b3df7a5e00983d0163ee4))

### Tests

* **desktop:** decouple status/tone test assertions from Tailwind class names ([8cd04d3](https://github.com/darkanakin41/atelier-ai/commit/8cd04d3a2a0f86827888e319c0a51f0924cd69ab))

## [2.21.3](https://github.com/darkanakin41/atelier-ai/compare/v2.21.2...v2.21.3) (2026-08-28)

### Bug Fixes

* **desktop:** guard resize mode's keydown handler against typing targets ([b9e97ec](https://github.com/darkanakin41/atelier-ai/commit/b9e97ec2becad40a98d55157bcb63930abf28048))
* **desktop:** reveal preview/panel tab via direct settings write, not a counter+ref race ([9d3c08f](https://github.com/darkanakin41/atelier-ai/commit/9d3c08fab87af31d5f0f634a0f187f0ea36e4b26))

### Documentation

* **changelog:** sync v2.21.2 [skip ci] ([5f222b2](https://github.com/darkanakin41/atelier-ai/commit/5f222b2d00ac31065f14a8f7d8e56836dac96bfc))

## [2.21.2](https://github.com/darkanakin41/atelier-ai/compare/v2.21.1...v2.21.2) (2026-08-28)

### Bug Fixes

* **desktop:** factor OS window focus into the per-pane unread gate ([5bf0bb7](https://github.com/darkanakin41/atelier-ai/commit/5bf0bb77d81068879d33a8e974bb4d2ba03158d5))
* **desktop:** gate workspace export env vars behind an explicit confirm ([fc75c5d](https://github.com/darkanakin41/atelier-ai/commit/fc75c5db89df3a86a7ef0d8a2cfb386f9edd9113))

### Documentation

* **changelog:** sync v2.21.1 [skip ci] ([684a409](https://github.com/darkanakin41/atelier-ai/commit/684a40959c1bb739df3537921a19fed7ebebc433))

## [2.21.1](https://github.com/darkanakin41/atelier-ai/compare/v2.21.0...v2.21.1) (2026-08-28)

### Bug Fixes

* **desktop:** apply the global default launch options setting ([450ab68](https://github.com/darkanakin41/atelier-ai/commit/450ab68cd27fa322998d6f492b6a8ec69f489805))
* **desktop:** stop DiffPanel's refresh button flickering disabled during background polling ([dcb8ffa](https://github.com/darkanakin41/atelier-ai/commit/dcb8ffa67992afd3e972c35d53fac1e9ac1a6323))

### Documentation

* **changelog:** sync v2.21.0 [skip ci] ([096e9ae](https://github.com/darkanakin41/atelier-ai/commit/096e9ae4bd94a182f8d689369c2968b84b9031e1))

## [2.21.0](https://github.com/darkanakin41/atelier-ai/compare/v2.20.3...v2.21.0) (2026-08-28)

### Features

* **desktop:** prefetch directory children on FileExplorer row hover ([5e99f41](https://github.com/darkanakin41/atelier-ai/commit/5e99f419f8d63345012256ffb1601d987039a1d2))

### Bug Fixes

* **desktop:** add KeyboardSensor so the pane drag handle is keyboard-operable ([5f9ba51](https://github.com/darkanakin41/atelier-ai/commit/5f9ba51f631cfb34014402e893407686385d3c11))

### Documentation

* **changelog:** sync v2.20.3 [skip ci] ([13af33e](https://github.com/darkanakin41/atelier-ai/commit/13af33e64a1b737b6f9aa56445f689f2ff82f8dc))

## [2.20.3](https://github.com/darkanakin41/atelier-ai/compare/v2.20.2...v2.20.3) (2026-08-27)

### Bug Fixes

* **desktop:** debounce and run CodeViewer regex search in a terminable worker ([20f5006](https://github.com/darkanakin41/atelier-ai/commit/20f5006e2d0ad7889f36fc70738dd62f8a7b51f0))

### Documentation

* **changelog:** sync v2.20.2 [skip ci] ([80f8730](https://github.com/darkanakin41/atelier-ai/commit/80f873078d08393c56b442d56968d5c4720747fa))

## [2.20.2](https://github.com/darkanakin41/atelier-ai/compare/v2.20.1...v2.20.2) (2026-08-27)

### Bug Fixes

* **desktop:** stop silently failing on a dropped folder, correct misleading docs ([77fc555](https://github.com/darkanakin41/atelier-ai/commit/77fc55595bc99916ddfa41bf0f9f5d7db9723bf8))

### Documentation

* **changelog:** sync v2.20.1 [skip ci] ([7eec2f0](https://github.com/darkanakin41/atelier-ai/commit/7eec2f00831722292f2fea629ee35d7bb721f255))

## [2.20.1](https://github.com/darkanakin41/atelier-ai/compare/v2.20.0...v2.20.1) (2026-08-27)

### Documentation

* **changelog:** sync v2.20.0 [skip ci] ([9ce8587](https://github.com/darkanakin41/atelier-ai/commit/9ce8587068758d6ee2e907354fc522338f4a8bdb))

### Code Refactors

* **desktop:** extract shared keyed-bounded-list store helper ([29aaf0d](https://github.com/darkanakin41/atelier-ai/commit/29aaf0d00c9b35690005d3dfe0c32531119aae96))

## [2.20.0](https://github.com/darkanakin41/atelier-ai/compare/v2.19.2...v2.20.0) (2026-08-27)

### Features

* **desktop:** render env-var editing for remote workspaces too ([e193ecb](https://github.com/darkanakin41/atelier-ai/commit/e193ecbbd637c401b886240efebd134f26d4ac99))

### Documentation

* **changelog:** sync v2.19.2 [skip ci] ([f4091d2](https://github.com/darkanakin41/atelier-ai/commit/f4091d205318dcec8669976d19fc4b989da2354b))

## [2.19.2](https://github.com/darkanakin41/atelier-ai/compare/v2.19.1...v2.19.2) (2026-08-27)

### Bug Fixes

* **desktop:** fall back to plain ssh in status_watch's remote poll loop ([45c8b66](https://github.com/darkanakin41/atelier-ai/commit/45c8b66294feacec9dfc7798ad4374474772df42))

### Documentation

* **changelog:** sync v2.19.1 [skip ci] ([1ace4e7](https://github.com/darkanakin41/atelier-ai/commit/1ace4e79e028322f496210ff5568051522082ce0))

## [2.19.1](https://github.com/darkanakin41/atelier-ai/compare/v2.19.0...v2.19.1) (2026-08-27)

### Bug Fixes

* **desktop:** sync PTY size after font-load terminal refit ([cf966c1](https://github.com/darkanakin41/atelier-ai/commit/cf966c138a66ba3ca60e34c09c4db5f5e2c7a961))

### Documentation

* **changelog:** sync v2.19.0 [skip ci] ([759269e](https://github.com/darkanakin41/atelier-ai/commit/759269ebe72d8ac74238b2a91790168e94e743ef))

## [2.19.0](https://github.com/darkanakin41/atelier-ai/compare/v2.18.1...v2.19.0) (2026-08-25)

### Features

* **desktop:** full-width project screen with collapsible env/launch sections ([300df76](https://github.com/darkanakin41/atelier-ai/commit/300df76cc6d81b98af453db8659c1d9c2ffb7939))

### Documentation

* **changelog:** sync v2.18.1 [skip ci] ([a32279e](https://github.com/darkanakin41/atelier-ai/commit/a32279e79b44fde86255e6e61f22ce6a80237caa))

### Code Refactors

* **desktop:** audit-driven layout and grouping fixes on project screen ([479e214](https://github.com/darkanakin41/atelier-ai/commit/479e214246576dee786cb56d1eafe8f367799d31))

## [2.18.1](https://github.com/darkanakin41/atelier-ai/compare/v2.18.0...v2.18.1) (2026-08-25)

### Bug Fixes

* **desktop:** expand ~ in remote path commands (folder browsing, sessions, git, screenshots) ([98173c1](https://github.com/darkanakin41/atelier-ai/commit/98173c19b668a2799dd3e4d6a86c6a1fa97fb267))

### Documentation

* **changelog:** sync v2.18.0 [skip ci] ([bb7d53a](https://github.com/darkanakin41/atelier-ai/commit/bb7d53a4f255f23ff0cc04e6306af64214c17a3b))

## [2.18.0](https://github.com/darkanakin41/atelier-ai/compare/v2.17.5...v2.18.0) (2026-08-25)

### Features

* **desktop:** merge Machines and SSH Hosts tabs, redesign account cards ([3ec0a6f](https://github.com/darkanakin41/atelier-ai/commit/3ec0a6feb9352d0947abe7df3076c87f8d67b571))

### Documentation

* **changelog:** sync v2.17.5 [skip ci] ([40ba4e7](https://github.com/darkanakin41/atelier-ai/commit/40ba4e72d845efb70b88b7786b86b4d1b1e4749b))

## [2.17.5](https://github.com/darkanakin41/atelier-ai/compare/v2.17.4...v2.17.5) (2026-08-25)

### Bug Fixes

* **desktop:** Skills panel rewrite — cut dead server half, render SKILL.md ([e26e2d5](https://github.com/darkanakin41/atelier-ai/commit/e26e2d53ede6ae617597c5a6cddcd66feac5a760))

### Documentation

* **changelog:** sync v2.17.4 [skip ci] ([63a984c](https://github.com/darkanakin41/atelier-ai/commit/63a984c0ca5878c5b00aae19946d8f67b30b75be))

## [2.17.4](https://github.com/darkanakin41/atelier-ai/compare/v2.17.3...v2.17.4) (2026-08-25)

### Bug Fixes

* **desktop:** align textarea and switch styling with input primitive ([113cb19](https://github.com/darkanakin41/atelier-ai/commit/113cb19b8e72dc51d80020a137a9b305baa39895))

### Documentation

* **changelog:** sync v2.17.3 [skip ci] ([5e84cd0](https://github.com/darkanakin41/atelier-ai/commit/5e84cd0e5cf44805a891fa33d0580b3be6161857))

## [2.17.3](https://github.com/darkanakin41/atelier-ai/compare/v2.17.2...v2.17.3) (2026-08-25)

### Bug Fixes

* **desktop:** always fall back to plain ssh connection when ControlMaster is broken ([dc612fb](https://github.com/darkanakin41/atelier-ai/commit/dc612fb21a6186ae0a42ece8906d0a6284c090e5))
* **desktop:** design-token cleanup — radius scale, elevation ring, signal-amber ([4c67daf](https://github.com/darkanakin41/atelier-ai/commit/4c67daf4b93079d1c062b621bafd9eda79ee55ac))
* **desktop:** Settings cleanup - checkmark, labels, FormRow, fieldsets, font-size UX ([ae8d812](https://github.com/darkanakin41/atelier-ai/commit/ae8d812deb0ce0c48c682cb877ef78bc08f74b9b))
* **desktop:** Settings polish — scope pill, tab persistence, StatusBar gating ([48ae3bb](https://github.com/darkanakin41/atelier-ai/commit/48ae3bb5d0407c83095a36b51713ba9f160eab8a))

### Documentation

* **changelog:** sync v2.17.2 [skip ci] ([08156ea](https://github.com/darkanakin41/atelier-ai/commit/08156eab56d0e256615d9f5c8726c0dbb1a558d1))

## [2.17.2](https://github.com/darkanakin41/atelier-ai/compare/v2.17.1...v2.17.2) (2026-08-25)

### Bug Fixes

* **desktop:** retry non-multiplexed on stale ssh ControlMaster socket ([5fea8a9](https://github.com/darkanakin41/atelier-ai/commit/5fea8a9dfbfaac9c4ae5fa7a1caef898fefbf182))
* **desktop:** rewrite empty/error copy across the entry flow ([667823c](https://github.com/darkanakin41/atelier-ai/commit/667823cf01558030fce8d154f4a204b73f04f386))

### Documentation

* **changelog:** sync v2.17.1 [skip ci] ([3177429](https://github.com/darkanakin41/atelier-ai/commit/31774292d0b83575fadb01dfcbde3129703b52f7))

## [2.17.1](https://github.com/darkanakin41/atelier-ai/compare/v2.17.0...v2.17.1) (2026-08-25)

### Bug Fixes

* **desktop:** labelled Dashboard import entry + Escape-to-cancel on inline forms ([a8b5c5d](https://github.com/darkanakin41/atelier-ai/commit/a8b5c5ded9757923ace210544cfdfad56fa3de14))

### Documentation

* **changelog:** sync v2.17.0 [skip ci] ([7e0c31e](https://github.com/darkanakin41/atelier-ai/commit/7e0c31e3bfef0843de12bae162cbc1ddae3d893c))

## [2.17.0](https://github.com/darkanakin41/atelier-ai/compare/v2.16.2...v2.17.0) (2026-08-25)

### Features

* **desktop:** Usage view - top-level view, stat tiles, trend chart, workspace rollup ([0e0bb3c](https://github.com/darkanakin41/atelier-ai/commit/0e0bb3cc7c773e1ecb4c5378e33f672c64558cb1))

### Documentation

* **changelog:** sync v2.16.2 [skip ci] ([e66667c](https://github.com/darkanakin41/atelier-ai/commit/e66667c7dc8623df77133f7154ae88f32bb42a25))

## [2.16.2](https://github.com/darkanakin41/atelier-ai/compare/v2.16.1...v2.16.2) (2026-08-25)

### Bug Fixes

* **desktop:** match projects by folder membership, not name+host ([176e8b9](https://github.com/darkanakin41/atelier-ai/commit/176e8b9f97a2f97aafdf5611850a9ab803d0e14b))

### Documentation

* **changelog:** sync v2.16.1 [skip ci] ([1fd16a5](https://github.com/darkanakin41/atelier-ai/commit/1fd16a5414e6a1ebd38c1a9ddab1bd90d331d784))

## [2.16.1](https://github.com/darkanakin41/atelier-ai/compare/v2.16.0...v2.16.1) (2026-08-25)

### Bug Fixes

* **desktop:** surface per-workspace settings outside the context menu ([8e7b484](https://github.com/darkanakin41/atelier-ai/commit/8e7b484b7a4acdc1752f4bffc773d66f355e70c5))

### Documentation

* **changelog:** sync v2.16.0 [skip ci] ([cb87e75](https://github.com/darkanakin41/atelier-ai/commit/cb87e75a497eff6b4145e470a9d8bd94fc3ffeef))

## [2.16.0](https://github.com/darkanakin41/atelier-ai/compare/v2.15.2...v2.16.0) (2026-08-25)

### Features

* **desktop:** preview images in the Code Viewer ([5b59811](https://github.com/darkanakin41/atelier-ai/commit/5b598117395c7e755df1eb90757c6378cebff6c4))

### Bug Fixes

* **desktop:** document optional markup annotation for a11y (WCAG 2.1.1) ([69a1479](https://github.com/darkanakin41/atelier-ai/commit/69a1479234ebf48110d45c0a4b476b5720004e32))

### Documentation

* **changelog:** sync v2.15.2 [skip ci] ([07fd2ee](https://github.com/darkanakin41/atelier-ai/commit/07fd2eedeeec866a63e48415482d65a6bddd2ae2))

## [2.15.2](https://github.com/darkanakin41/atelier-ai/compare/v2.15.1...v2.15.2) (2026-08-25)

### Bug Fixes

* **desktop:** replace focus-terminal event with a per-pane focus registry ([a5260e6](https://github.com/darkanakin41/atelier-ai/commit/a5260e6ae44559a4611a57cbde2867ce8c3b2c4e))

### Documentation

* **changelog:** sync v2.15.1 [skip ci] ([a74dd2f](https://github.com/darkanakin41/atelier-ai/commit/a74dd2f650e5f28ebb41b3307ac7006f1bec9975))

### Miscellaneous Chores

* **desktop:** replace default Tauri icon with app-branded icon ([b6d4c98](https://github.com/darkanakin41/atelier-ai/commit/b6d4c980769cfc2b417b294e90eb77a4109172bf))

## [2.15.1](https://github.com/darkanakin41/atelier-ai/compare/v2.15.0...v2.15.1) (2026-08-25)

### Bug Fixes

* **desktop:** make the Preview/Browser tab an honest remote control ([09572a3](https://github.com/darkanakin41/atelier-ai/commit/09572a3e289fb52612259a751f678ff7d55c9931))

### Documentation

* **changelog:** sync v2.15.0 [skip ci] ([1adbf10](https://github.com/darkanakin41/atelier-ai/commit/1adbf1013b5ed626a13f3cadeb095f3d66dc4a35))

## [2.15.0](https://github.com/darkanakin41/atelier-ai/compare/v2.14.1...v2.15.0) (2026-08-25)

### Features

* **projects:** inherit env and launch defaults from project to workspace ([720a7d0](https://github.com/darkanakin41/atelier-ai/commit/720a7d0731a1271ce1322c9ff6d4075f5a8262e5))

### Documentation

* **changelog:** sync v2.14.1 [skip ci] ([f408d0a](https://github.com/darkanakin41/atelier-ai/commit/f408d0a9ed79bf69d419764d9cd9d224a77b44fc))

## [2.14.1](https://github.com/darkanakin41/atelier-ai/compare/v2.14.0...v2.14.1) (2026-08-24)

### Bug Fixes

* **desktop:** give PaneTabRail real tablist semantics ([03ad953](https://github.com/darkanakin41/atelier-ai/commit/03ad9537513bdab4dd103a347ad65067a4d0fdfb))

### Documentation

* **changelog:** sync v2.14.0 [skip ci] ([7e6f85c](https://github.com/darkanakin41/atelier-ai/commit/7e6f85c8ecd293ed65ef9a62c9c405c9e1cb099a))

## [2.14.0](https://github.com/darkanakin41/atelier-ai/compare/v2.13.1...v2.14.0) (2026-08-24)

### Features

* **desktop:** colour, stroke width, pin, text and redo for markup toolbar ([3756dfe](https://github.com/darkanakin41/atelier-ai/commit/3756dfec0ff1a1b79a6fc4b4c9b93337dffd9f30))

### Documentation

* **changelog:** sync v2.13.1 [skip ci] ([e0b0b2e](https://github.com/darkanakin41/atelier-ai/commit/e0b0b2ea1468551207130de912c631a9c1666a35))

## [2.13.1](https://github.com/darkanakin41/atelier-ai/compare/v2.13.0...v2.13.1) (2026-08-24)

### Bug Fixes

* **desktop:** unify env-var editing into WorkspaceConfigPanel ([2a77323](https://github.com/darkanakin41/atelier-ai/commit/2a77323dfd8d04b0d8ea5b42b18fb5d03cb9fa8f))

### Documentation

* **changelog:** sync v2.13.0 [skip ci] ([0d1737d](https://github.com/darkanakin41/atelier-ai/commit/0d1737d6f68c8eef5a35ea62ce2769eed336e40a))

## [2.13.0](https://github.com/darkanakin41/atelier-ai/compare/v2.12.13...v2.13.0) (2026-08-24)

### Features

* **desktop:** git-repo and worktree awareness in the folder-add flow ([a521fea](https://github.com/darkanakin41/atelier-ai/commit/a521fea3cb761bafd8137ad6a7df440e62e34080))

### Documentation

* **changelog:** sync v2.12.13 [skip ci] ([233893d](https://github.com/darkanakin41/atelier-ai/commit/233893d8bf3e5002849cbc3eff8e66998cad12c3))

## [2.12.13](https://github.com/darkanakin41/atelier-ai/compare/v2.12.12...v2.12.13) (2026-08-24)

### Bug Fixes

* **desktop:** add breadcrumb, keyboard nav, and recent paths to remote folder picker ([e09cefc](https://github.com/darkanakin41/atelier-ai/commit/e09cefc5735f9cbb533ffe646de3d471cd0459dd))

### Documentation

* **changelog:** sync v2.12.12 [skip ci] ([33d640f](https://github.com/darkanakin41/atelier-ai/commit/33d640fb4d0b6ecc7794b60d650127c0dbe9e38f))

## [2.12.12](https://github.com/darkanakin41/atelier-ai/compare/v2.12.11...v2.12.12) (2026-08-24)

### Bug Fixes

* **preview:** populate grab-sheet page title from document.title ([2dc85ad](https://github.com/darkanakin41/atelier-ai/commit/2dc85ad2dac94fe83cb5ba90773e967036791df1))

### Documentation

* **changelog:** sync v2.12.11 [skip ci] ([7191e3f](https://github.com/darkanakin41/atelier-ai/commit/7191e3f64fdabfb43a46430b0cd01787594d26a3))

## [2.12.11](https://github.com/darkanakin41/atelier-ai/compare/v2.12.10...v2.12.11) (2026-08-24)

### Bug Fixes

* **preview:** show a live preview of the grab-sheet message before Attach ([ac5ca4a](https://github.com/darkanakin41/atelier-ai/commit/ac5ca4aa82c5104f7fae5de52f97c1eca6c2c6e1))

### Documentation

* **changelog:** sync v2.12.10 [skip ci] ([f4b1529](https://github.com/darkanakin41/atelier-ai/commit/f4b152990ac75c39fe9b377af7f987a1129c059c))

## [2.12.10](https://github.com/darkanakin41/atelier-ai/compare/v2.12.9...v2.12.10) (2026-08-24)

### Bug Fixes

* **preview:** label Attach to AI with its resolved target pane ([03eba01](https://github.com/darkanakin41/atelier-ai/commit/03eba0100bcf6f987757b2bcb556c563660496ec))

### Documentation

* **changelog:** sync v2.12.9 [skip ci] ([d5db761](https://github.com/darkanakin41/atelier-ai/commit/d5db7612376cd69cf6e124122c4c56c5351ec43c))

## [2.12.9](https://github.com/darkanakin41/atelier-ai/compare/v2.12.8...v2.12.9) (2026-08-24)

### Bug Fixes

* **a11y:** make truncated dynamic text recoverable via title (WCAG 1.4.13) ([00e1a94](https://github.com/darkanakin41/atelier-ai/commit/00e1a940e9da6f2f55eaa59d758573e6103d474d))

### Documentation

* **changelog:** sync v2.12.8 [skip ci] ([20231a6](https://github.com/darkanakin41/atelier-ai/commit/20231a642fa0fb48a24a4fe13225de1c5442a1e2))

## [2.12.8](https://github.com/darkanakin41/atelier-ai/compare/v2.12.7...v2.12.8) (2026-08-24)

### Bug Fixes

* **preview:** keep grab confirmation sheet alive when grab mode disarms ([8512759](https://github.com/darkanakin41/atelier-ai/commit/85127597f595b02e86286c61c470bed6f25a9848))

### Documentation

* **changelog:** sync v2.12.7 [skip ci] ([2a58215](https://github.com/darkanakin41/atelier-ai/commit/2a5821571ff7fe197d6d7f692ffd13dfb8b77ff1))

## [2.12.7](https://github.com/darkanakin41/atelier-ai/compare/v2.12.6...v2.12.7) (2026-08-24)

### Bug Fixes

* **desktop:** distinguish permission-denied from empty in remote folder picker ([55e7496](https://github.com/darkanakin41/atelier-ai/commit/55e749680e4cc1c2fb3ccad4740775e594560ede))

### Documentation

* **changelog:** sync v2.12.6 [skip ci] ([e986a75](https://github.com/darkanakin41/atelier-ai/commit/e986a75d9fe3279fae2760180b6cac6b9b6d89a0))

## [2.12.6](https://github.com/darkanakin41/atelier-ai/compare/v2.12.5...v2.12.6) (2026-08-24)

### Bug Fixes

* **ssh:** multiplex remote_ls and keep the folder picker responsive during load ([4638b93](https://github.com/darkanakin41/atelier-ai/commit/4638b93c39540dda0a7952096eb67096fdada29a))

### Documentation

* **changelog:** sync v2.12.5 [skip ci] ([f40c547](https://github.com/darkanakin41/atelier-ai/commit/f40c54747f0dce184694bdea8415098811c48de5))

## [2.12.5](https://github.com/darkanakin41/atelier-ai/compare/v2.12.4...v2.12.5) (2026-08-24)

### Bug Fixes

* **desktop:** require explicit selection in remote folder picker ([b288cde](https://github.com/darkanakin41/atelier-ai/commit/b288cdefe7e9379a503988706b6c96542897b828))

### Documentation

* **changelog:** sync v2.12.4 [skip ci] ([76321b6](https://github.com/darkanakin41/atelier-ai/commit/76321b680751134b7be53c1c6e5ea1bd5485a55b))

## [2.12.4](https://github.com/darkanakin41/atelier-ai/compare/v2.12.3...v2.12.4) (2026-08-24)

### Bug Fixes

* **grab:** surface the captured component name and computed styles ([a9fc870](https://github.com/darkanakin41/atelier-ai/commit/a9fc870639fd72c36b0f30499e09af3eb7f960f1))

### Documentation

* **changelog:** sync v2.12.3 [skip ci] ([9c75c19](https://github.com/darkanakin41/atelier-ai/commit/9c75c1968f63b08d401b6c72af8c6f27feb3fd0e))

## [2.12.3](https://github.com/darkanakin41/atelier-ai/compare/v2.12.2...v2.12.3) (2026-08-23)

### Bug Fixes

* **grab:** stop sending the unannotated capture when the composite is over budget ([3d0c231](https://github.com/darkanakin41/atelier-ai/commit/3d0c231bf76e8f9d9fdc21562cc56a46ec0f6cbd))

### Documentation

* **changelog:** sync v2.12.2 [skip ci] ([50dfce0](https://github.com/darkanakin41/atelier-ai/commit/50dfce023c7928e5faeb7e862ead977ca7e812cf))

## [2.12.2](https://github.com/darkanakin41/atelier-ai/compare/v2.12.1...v2.12.2) (2026-08-23)

### Bug Fixes

* **explorer:** keep Recent files collapsible and remembered ([a273815](https://github.com/darkanakin41/atelier-ai/commit/a27381582c3e122054ce220ca493ea702c9818aa))

### Documentation

* **changelog:** sync v2.12.1 [skip ci] ([4ee3605](https://github.com/darkanakin41/atelier-ai/commit/4ee3605e281efad6ce3cbeda02f9d8620ce2b23e))

## [2.12.1](https://github.com/darkanakin41/atelier-ai/compare/v2.12.0...v2.12.1) (2026-08-23)

### Bug Fixes

* **desktop:** mark exact search-match ranges in CodeViewer ([9650354](https://github.com/darkanakin41/atelier-ai/commit/9650354b1808edcdaa0078a1d3a36e5139371ddf))
* **desktop:** render unfiltered recent history on the Dashboard ([594d04a](https://github.com/darkanakin41/atelier-ai/commit/594d04afd251efb2efff7c78f277f1a06527f8a4))

### Documentation

* **changelog:** sync v2.12.0 [skip ci] ([ff40b1c](https://github.com/darkanakin41/atelier-ai/commit/ff40b1cd523d0e30f1b7d8e035e50e4d3f49731e))

## [2.12.0](https://github.com/darkanakin41/atelier-ai/compare/v2.11.3...v2.12.0) (2026-08-23)

### Features

* **desktop:** turn the Dashboard into a status board ([6ebd56f](https://github.com/darkanakin41/atelier-ai/commit/6ebd56f1aa03efa65ec3f1902a878efc11db911a))

### Documentation

* **changelog:** sync v2.11.3 [skip ci] ([9a590d5](https://github.com/darkanakin41/atelier-ai/commit/9a590d5c05fb540223c87a81680ce45eb3ae1210))

## [2.11.3](https://github.com/darkanakin41/atelier-ai/compare/v2.11.2...v2.11.3) (2026-08-23)

### Bug Fixes

* **desktop:** render the +/- origin glyph in the split diff view ([9870749](https://github.com/darkanakin41/atelier-ai/commit/9870749d7eab7f3117b388ed80742e6ca9fdff08))

### Documentation

* **changelog:** sync v2.11.2 [skip ci] ([5c0569d](https://github.com/darkanakin41/atelier-ai/commit/5c0569d10d22da820c7e5f1f9f70f0042d18772d))

## [2.11.2](https://github.com/darkanakin41/atelier-ai/compare/v2.11.1...v2.11.2) (2026-08-23)

### Bug Fixes

* **desktop:** drop MACHINE from project creation, decide host at folder-add time ([a59f950](https://github.com/darkanakin41/atelier-ai/commit/a59f950baae9d118c00941c254915f0a1ca8fb54))

### Documentation

* **changelog:** sync v2.11.1 [skip ci] ([39cf45d](https://github.com/darkanakin41/atelier-ai/commit/39cf45dc8973c04ab34b1655c44de2f9acf13e41))

## [2.11.1](https://github.com/darkanakin41/atelier-ai/compare/v2.11.0...v2.11.1) (2026-08-23)

### Bug Fixes

* **desktop:** enable search for markdown files and add a Raw/Rendered toggle ([c281d04](https://github.com/darkanakin41/atelier-ai/commit/c281d04f9133495fd7b20005e601c0d37ef28ccd))

### Documentation

* **changelog:** sync v2.11.0 [skip ci] ([527d110](https://github.com/darkanakin41/atelier-ai/commit/527d110437f6f0fdd7589027324932530b9907a1))

## [2.11.0](https://github.com/darkanakin41/atelier-ai/compare/v2.10.5...v2.11.0) (2026-08-23)

### Features

* **desktop:** add drag-and-drop folder entry to the Dashboard ([79a3169](https://github.com/darkanakin41/atelier-ai/commit/79a3169808fc3c1d3869db7907a881c7676bc74f))

### Documentation

* **changelog:** sync v2.10.5 [skip ci] ([7077f2d](https://github.com/darkanakin41/atelier-ai/commit/7077f2d8a1dd9b8154b7857b1f2317ccc5f90ad8))

## [2.10.5](https://github.com/darkanakin41/atelier-ai/compare/v2.10.4...v2.10.5) (2026-08-23)

### Bug Fixes

* **desktop:** unify CodeViewer header so hideHeader only hides the filename ([71bba91](https://github.com/darkanakin41/atelier-ai/commit/71bba91f73d2eb86dd5d95f5745d7b35f6d746de))

### Documentation

* **changelog:** sync v2.10.4 [skip ci] ([66f4538](https://github.com/darkanakin41/atelier-ai/commit/66f4538306fd8310f901895d19d8d74dd7887dcc))

## [2.10.4](https://github.com/darkanakin41/atelier-ai/compare/v2.10.3...v2.10.4) (2026-08-23)

### Bug Fixes

* **desktop:** make the folder, not the project, the dashboard's first-run entry point ([687ed78](https://github.com/darkanakin41/atelier-ai/commit/687ed78d05a9b0398843badc9e518e7b50d93e4c))

### Documentation

* **changelog:** sync v2.10.3 [skip ci] ([be35128](https://github.com/darkanakin41/atelier-ai/commit/be35128fc22d753d925efd798a4c825f046f06ae))

## [2.10.3](https://github.com/darkanakin41/atelier-ai/compare/v2.10.2...v2.10.3) (2026-08-23)

### Bug Fixes

* **a11y:** render SettingsScreen as a real modal dialog with a focus trap ([6aaad41](https://github.com/darkanakin41/atelier-ai/commit/6aaad419b49d568ab538e42d26fd961de19a9d9e))

### Documentation

* **changelog:** sync v2.10.2 [skip ci] ([b9f538b](https://github.com/darkanakin41/atelier-ai/commit/b9f538bea5d152331c64c854fa071b4dbe98bff0))

## [2.10.2](https://github.com/darkanakin41/atelier-ai/compare/v2.10.1...v2.10.2) (2026-08-23)

### Bug Fixes

* **desktop:** add app-level aria-live announcer for agent state changes ([ab961c5](https://github.com/darkanakin41/atelier-ai/commit/ab961c5b81601e88d9375f5361320f04c820d6d1))

### Documentation

* **changelog:** sync v2.10.1 [skip ci] ([5c203a0](https://github.com/darkanakin41/atelier-ai/commit/5c203a02a99ba5a11cc5bcbecea5d9df31d5367f))

## [2.10.1](https://github.com/darkanakin41/atelier-ai/compare/v2.10.0...v2.10.1) (2026-08-23)

### Bug Fixes

* **desktop:** collapse cold-start to a single Open a folder action ([f53ab73](https://github.com/darkanakin41/atelier-ai/commit/f53ab73e773936039137b454e9b74749cfb78c3c))

### Documentation

* **changelog:** sync v2.10.0 [skip ci] ([5edda97](https://github.com/darkanakin41/atelier-ai/commit/5edda97a3f9df916bc08face357be6ef153a8720))

## [2.10.0](https://github.com/darkanakin41/atelier-ai/compare/v2.9.1...v2.10.0) (2026-08-23)

### Features

* **explorer:** add context-menu actions for file rows ([301d340](https://github.com/darkanakin41/atelier-ai/commit/301d34029357c0862da6269caa9badae45de8451))

### Documentation

* **changelog:** sync v2.9.1 [skip ci] ([8faf963](https://github.com/darkanakin41/atelier-ai/commit/8faf9632bc7ac2c86c79fcd58070197d7c82d091))

## [2.9.1](https://github.com/darkanakin41/atelier-ai/compare/v2.9.0...v2.9.1) (2026-08-23)

### Bug Fixes

* **a11y:** add keyboard navigation to the file explorer ([c63a8b6](https://github.com/darkanakin41/atelier-ai/commit/c63a8b6c715207349f108ce4cadea1e4956d4d36))

### Documentation

* **changelog:** sync v2.9.0 [skip ci] ([9f3d505](https://github.com/darkanakin41/atelier-ai/commit/9f3d50586f436f51ce77cecbb9d3d4c433dc3a34))

## [2.9.0](https://github.com/darkanakin41/atelier-ai/compare/v2.8.1...v2.9.0) (2026-08-23)

### Features

* **a11y:** add a screen reader mode toggle for the terminal ([b8cff3a](https://github.com/darkanakin41/atelier-ai/commit/b8cff3a8a27004afed04788964dea20845a7cb04))

### Documentation

* **changelog:** sync v2.8.1 [skip ci] ([c616078](https://github.com/darkanakin41/atelier-ai/commit/c6160784d33ecc6001f3175cb2c9707487fc477f))

## [2.8.1](https://github.com/darkanakin41/atelier-ai/compare/v2.8.0...v2.8.1) (2026-08-23)

### Bug Fixes

* **desktop:** replace the file explorer with an expandable tree ([9c30381](https://github.com/darkanakin41/atelier-ai/commit/9c30381c22f044796b38cb481910e4c0f07c4205))

### Documentation

* **changelog:** sync v2.8.0 [skip ci] ([6a5dfe0](https://github.com/darkanakin41/atelier-ai/commit/6a5dfe00aefd9eed3bdf07bb0a0ff37c9a37339f))

## [2.8.0](https://github.com/darkanakin41/atelier-ai/compare/v2.7.9...v2.8.0) (2026-08-23)

### Features

* **desktop:** Ctrl+P fuzzy file open and a persistent explorer filter ([c59660d](https://github.com/darkanakin41/atelier-ai/commit/c59660d9d917d900ec978b527d8e9c00601a3f11))

### Documentation

* **changelog:** sync v2.7.9 [skip ci] ([94ef3e0](https://github.com/darkanakin41/atelier-ai/commit/94ef3e05cd0d65efff861475da7c12e26ee3670b))

## [2.7.9](https://github.com/darkanakin41/atelier-ai/compare/v2.7.8...v2.7.9) (2026-08-23)

### Bug Fixes

* **desktop:** bind panel toggle/tab shortcuts (Ctrl+Shift+B, Ctrl+Shift+D/F) ([8d6387a](https://github.com/darkanakin41/atelier-ai/commit/8d6387aeb295a3feae021eb51f7e47ed3533c877))

### Documentation

* **changelog:** sync v2.7.8 [skip ci] ([f54a0cb](https://github.com/darkanakin41/atelier-ai/commit/f54a0cb787d51b349e7377a5c468f5c8363330a7))

## [2.7.8](https://github.com/darkanakin41/atelier-ai/compare/v2.7.7...v2.7.8) (2026-08-23)

### Bug Fixes

* **desktop:** scope the workspace panel to the selected multi-root workspace root ([7d15f32](https://github.com/darkanakin41/atelier-ai/commit/7d15f32c62d853b6b29064690cb31a6faf6bcc0b))

### Documentation

* **changelog:** sync v2.7.7 [skip ci] ([17317e7](https://github.com/darkanakin41/atelier-ai/commit/17317e7eb1c30acaaa66230737d7a7dd5f3b960e))

## [2.7.7](https://github.com/darkanakin41/atelier-ai/compare/v2.7.6...v2.7.7) (2026-08-23)

### Bug Fixes

* **a11y:** make ResizeHandle focusable and keyboard-operable ([9399f12](https://github.com/darkanakin41/atelier-ai/commit/9399f1260927152517f5a0c54fc2a39dccfc6de4))

### Documentation

* **changelog:** sync v2.7.6 [skip ci] ([9441d77](https://github.com/darkanakin41/atelier-ai/commit/9441d77f8ab2858e2d8c33bba942e5b804e37026))

## [2.7.6](https://github.com/darkanakin41/atelier-ai/compare/v2.7.5...v2.7.6) (2026-08-23)

### Bug Fixes

* **desktop:** stop resize handles stealing 8px of the neighbouring terminal ([1dadcd8](https://github.com/darkanakin41/atelier-ai/commit/1dadcd8e81ec0f2c460fa9fc2a1e89f06dd78dff))

### Documentation

* **changelog:** sync v2.7.5 [skip ci] ([efe582c](https://github.com/darkanakin41/atelier-ai/commit/efe582cf4b41b76cc398dd4c661f93177e32f40d))

## [2.7.5](https://github.com/darkanakin41/atelier-ai/compare/v2.7.4...v2.7.5) (2026-08-23)

### Bug Fixes

* **desktop:** unify Dashboard label and add a real New workspace command ([8612283](https://github.com/darkanakin41/atelier-ai/commit/8612283f85c71a17057ab3450100974e09051998))

### Documentation

* **changelog:** sync v2.7.4 [skip ci] ([3e51cbd](https://github.com/darkanakin41/atelier-ai/commit/3e51cbd483ef484a28dc995d9ae16cc39b849724))

## [2.7.4](https://github.com/darkanakin41/atelier-ai/compare/v2.7.3...v2.7.4) (2026-08-23)

### Bug Fixes

* **sidebar:** always show workspace filter, widen match, keep grouping ([1da4308](https://github.com/darkanakin41/atelier-ai/commit/1da4308716bb7aa2d1b7850e28465c0b4b435f74))

### Documentation

* **changelog:** sync v2.7.3 [skip ci] ([1694480](https://github.com/darkanakin41/atelier-ai/commit/169448049f0043595c48428484f2fd5156882417))

## [2.7.3](https://github.com/darkanakin41/atelier-ai/compare/v2.7.2...v2.7.3) (2026-08-23)

### Bug Fixes

* **sidebar:** let arrow-key navigation cross group boundaries, add focus shortcut ([a64b723](https://github.com/darkanakin41/atelier-ai/commit/a64b72380e8983dcd84f4c1b4c5de45c55fbef9a))

### Documentation

* **changelog:** sync v2.7.2 [skip ci] ([994f94e](https://github.com/darkanakin41/atelier-ai/commit/994f94e56b56fb5a1e72cf82c2bb2947031ac001))

## [2.7.2](https://github.com/darkanakin41/atelier-ai/compare/v2.7.1...v2.7.2) (2026-08-23)

### Bug Fixes

* **diff:** make split view usable at narrow panel widths ([e659c2c](https://github.com/darkanakin41/atelier-ai/commit/e659c2c75a0ab3dc3c8d661334352e891ce78466))

### Documentation

* **changelog:** sync v2.7.1 [skip ci] ([d371ae9](https://github.com/darkanakin41/atelier-ai/commit/d371ae9e96fb3434cb1155bcd14f025811d2a8c7))

## [2.7.1](https://github.com/darkanakin41/atelier-ai/compare/v2.7.0...v2.7.1) (2026-08-23)

### Bug Fixes

* **diff:** jump between a diff row and its file, in either direction ([923d6fd](https://github.com/darkanakin41/atelier-ai/commit/923d6fdabd94000c66fd0217f1b557836b4b99b8))

### Documentation

* **changelog:** sync v2.7.0 [skip ci] ([0f7b862](https://github.com/darkanakin41/atelier-ai/commit/0f7b8627d54aa688833ab5f7f38ba4b307fffa4d))

## [2.7.0](https://github.com/darkanakin41/atelier-ai/compare/v2.6.8...v2.7.0) (2026-08-23)

### Features

* **diff:** show change-size summary — tab badge and per-file/total +/- counts ([5a78ead](https://github.com/darkanakin41/atelier-ai/commit/5a78ead2ccab1ec4fe3c865a3ead3986fd418f6e))

### Documentation

* **changelog:** sync v2.6.8 [skip ci] ([d15b0cc](https://github.com/darkanakin41/atelier-ai/commit/d15b0cc67aca92c34107de97dc85ecda7455b57e))

## [2.6.8](https://github.com/darkanakin41/atelier-ai/compare/v2.6.7...v2.6.8) (2026-08-23)

### Bug Fixes

* **diff:** virtualize the diff hunk/line list ([aba92e8](https://github.com/darkanakin41/atelier-ai/commit/aba92e82646fb6ec33189d47ffd35bd23249aa12))

### Documentation

* **changelog:** sync v2.6.7 [skip ci] ([e2c4c58](https://github.com/darkanakin41/atelier-ai/commit/e2c4c588cbc3e4f28b627ece66ba33a68150efd6))

## [2.6.7](https://github.com/darkanakin41/atelier-ai/compare/v2.6.6...v2.6.7) (2026-08-23)

### Bug Fixes

* **a11y:** restore keyboard access to pane header controls (WCAG 2.1.1) ([cded0a3](https://github.com/darkanakin41/atelier-ai/commit/cded0a32e1108a31256553db77d22fdb1827323f))

### Documentation

* **changelog:** sync v2.6.6 [skip ci] ([a59b5f0](https://github.com/darkanakin41/atelier-ai/commit/a59b5f060c0f8eff9b787f2ee28b861892b6b935))

## [2.6.6](https://github.com/darkanakin41/atelier-ai/compare/v2.6.5...v2.6.6) (2026-08-23)

### Bug Fixes

* **desktop:** indicate in the chrome when Settings or a Project screen is open ([8fcb976](https://github.com/darkanakin41/atelier-ai/commit/8fcb9766fdd22f01fd812dca71e3ff5b6fa88742))

### Documentation

* **changelog:** sync v2.6.5 [skip ci] ([4d71e6f](https://github.com/darkanakin41/atelier-ai/commit/4d71e6fd5d6b4e9a4248c20cf7712f397bb4b380))

## [2.6.5](https://github.com/darkanakin41/atelier-ai/compare/v2.6.4...v2.6.5) (2026-08-23)

### Bug Fixes

* **desktop:** persist layout state and scope panel per workspace ([4b8e459](https://github.com/darkanakin41/atelier-ai/commit/4b8e4594e891cded217d0473984b43457c25f8ec))

### Documentation

* **changelog:** sync v2.6.4 [skip ci] ([3876052](https://github.com/darkanakin41/atelier-ai/commit/38760520fdb9383113cd64e0b27786789d997b5b))

## [2.6.4](https://github.com/darkanakin41/atelier-ai/compare/v2.6.3...v2.6.4) (2026-08-23)

### Bug Fixes

* **desktop:** reorder header cluster by usage frequency ([a824fb8](https://github.com/darkanakin41/atelier-ai/commit/a824fb84e3d1cecee7e345414a99ddaa01d680eb))

### Documentation

* **changelog:** sync v2.6.3 [skip ci] ([ba14910](https://github.com/darkanakin41/atelier-ai/commit/ba14910c3a46d650d3091a7b33f957b87aeabcdf))

## [2.6.3](https://github.com/darkanakin41/atelier-ai/compare/v2.6.2...v2.6.3) (2026-08-22)

### Bug Fixes

* **notifications:** stop popover close from stealing focus after a jump ([8bbd093](https://github.com/darkanakin41/atelier-ai/commit/8bbd093a91435385e5503f38df92c09a4001af96))

### Documentation

* **changelog:** sync v2.6.2 [skip ci] ([1854a55](https://github.com/darkanakin41/atelier-ai/commit/1854a5590cc43a59a0dd4a8bd8ec391363321e7f))

## [2.6.2](https://github.com/darkanakin41/atelier-ai/compare/v2.6.1...v2.6.2) (2026-08-22)

### Bug Fixes

* **desktop:** stop notification center marking everything read on close, add undo for Clear all ([9cd166f](https://github.com/darkanakin41/atelier-ai/commit/9cd166fc057ef0430c8b1cb6c86660b9cf786205))

### Documentation

* **changelog:** sync v2.6.1 [skip ci] ([cc11af9](https://github.com/darkanakin41/atelier-ai/commit/cc11af92902956bdf5ea253a7eb167c9c2ffaae8))

## [2.6.1](https://github.com/darkanakin41/atelier-ai/compare/v2.6.0...v2.6.1) (2026-08-22)

### Bug Fixes

* **diff:** add refresh control and remote polling to the diff panel ([ec7f303](https://github.com/darkanakin41/atelier-ai/commit/ec7f30358bff99b425ac1939a1592b7d7ebeb7fb))

### Documentation

* **changelog:** sync v2.6.0 [skip ci] ([e49904a](https://github.com/darkanakin41/atelier-ai/commit/e49904a2b202bf1e856773c0d9eb305f88d7398d))

## [2.6.0](https://github.com/darkanakin41/atelier-ai/compare/v2.5.3...v2.6.0) (2026-08-22)

### Features

* **desktop:** line numbers, syntax highlighting, and intra-line diff in the diff viewer ([6b86956](https://github.com/darkanakin41/atelier-ai/commit/6b86956ef6ee437672f0a6e23de59b50d953db12))

### Documentation

* **changelog:** sync v2.5.3 [skip ci] ([54756cc](https://github.com/darkanakin41/atelier-ai/commit/54756ccc791c82c289287cc04e0955545c9859b6))

## [2.5.3](https://github.com/darkanakin41/atelier-ai/compare/v2.5.2...v2.5.3) (2026-08-22)

### Bug Fixes

* **diff:** distinguish diff loading state from empty state ([dc894f6](https://github.com/darkanakin41/atelier-ai/commit/dc894f6d2ba6c0eb3fb1efcff52a8710105125c4))

### Documentation

* **changelog:** sync v2.5.2 [skip ci] ([f71b724](https://github.com/darkanakin41/atelier-ai/commit/f71b724d9b6435d4e9a7dfc6cd6c21c95f98fe5f))

## [2.5.2](https://github.com/darkanakin41/atelier-ai/compare/v2.5.1...v2.5.2) (2026-08-22)

### Bug Fixes

* **desktop:** surface the active Claude account and resolved model in the status bar ([8216a81](https://github.com/darkanakin41/atelier-ai/commit/8216a81ac6277043a423cdf10451be7034257c35))

### Documentation

* **changelog:** sync v2.5.1 [skip ci] ([75095a2](https://github.com/darkanakin41/atelier-ai/commit/75095a2d269bea0f88366f7982b066db90800b57))

## [2.5.1](https://github.com/darkanakin41/atelier-ai/compare/v2.5.0...v2.5.1) (2026-08-22)

### Bug Fixes

* **desktop:** stop mouse hover hijacking command palette keyboard selection ([0250f6f](https://github.com/darkanakin41/atelier-ai/commit/0250f6f73939604ada86fcac8fc368eaea67232c))

### Documentation

* **changelog:** sync v2.5.0 [skip ci] ([c25bd8d](https://github.com/darkanakin41/atelier-ai/commit/c25bd8dd95131c6039ef4c421c144cd6054a52dc))

## [2.5.0](https://github.com/darkanakin41/atelier-ai/compare/v2.4.2...v2.5.0) (2026-08-22)

### Features

* **command-palette:** extend palette to projects, files, scripts, and workspace actions ([16a8e32](https://github.com/darkanakin41/atelier-ai/commit/16a8e32176ff0a6430d605002f6f7689384daf78))

### Documentation

* **changelog:** sync v2.4.2 [skip ci] ([2973c47](https://github.com/darkanakin41/atelier-ai/commit/2973c47ccf7acfcbd9c80deda197f8aca06bbf65))

## [2.4.2](https://github.com/darkanakin41/atelier-ai/compare/v2.4.1...v2.4.2) (2026-08-22)

### Bug Fixes

* **command-palette:** keep sessions searchable when a query is typed ([296d169](https://github.com/darkanakin41/atelier-ai/commit/296d1691c8b06ef28f8291d7d287b589cbf11de0))

### Documentation

* **changelog:** sync v2.4.1 [skip ci] ([d077187](https://github.com/darkanakin41/atelier-ai/commit/d07718722aebabc12e54afc4c1cea018daa6d489))

## [2.4.1](https://github.com/darkanakin41/atelier-ai/compare/v2.4.0...v2.4.1) (2026-08-22)

### Bug Fixes

* **desktop:** show staged changes in the diff panel ([ae55957](https://github.com/darkanakin41/atelier-ai/commit/ae559572b411cbedf7b90b3c43f61f3c7858fa47))

### Documentation

* **changelog:** sync v2.4.0 [skip ci] ([4f366bd](https://github.com/darkanakin41/atelier-ai/commit/4f366bdbdd1be556a6644ef898a1d9168064bf79))

## [2.4.0](https://github.com/darkanakin41/atelier-ai/compare/v2.3.4...v2.4.0) (2026-08-22)

### Features

* **command-palette:** add fuzzy matching and multi-span highlighting ([9632bda](https://github.com/darkanakin41/atelier-ai/commit/9632bda958f06d603350f0b6b075684de768d2ce))

### Documentation

* **changelog:** sync v2.3.4 [skip ci] ([b7a8583](https://github.com/darkanakin41/atelier-ai/commit/b7a85839c80288136c4c7e75dcb1e8df518de235))

## [2.3.4](https://github.com/darkanakin41/atelier-ai/compare/v2.3.3...v2.3.4) (2026-08-22)

### Bug Fixes

* **sidebar:** render projects with zero workspaces ([5823b08](https://github.com/darkanakin41/atelier-ai/commit/5823b085067f79fad083860b8269237c73aa673f))

### Documentation

* **changelog:** sync v2.3.3 [skip ci] ([010af8a](https://github.com/darkanakin41/atelier-ai/commit/010af8a2c5e778ea0ed85fd32cb76453b288ece4))

## [2.3.3](https://github.com/darkanakin41/atelier-ai/compare/v2.3.2...v2.3.3) (2026-08-22)

### Bug Fixes

* **sidebar:** make the attention rollup readable and clickable ([8121a9b](https://github.com/darkanakin41/atelier-ai/commit/8121a9bec906549682b35120a65610f0217669bc))

### Documentation

* **changelog:** sync v2.3.2 [skip ci] ([59586cb](https://github.com/darkanakin41/atelier-ai/commit/59586cb7e99e3b8d8baa8b0e6dcc044537957d56))

## [2.3.2](https://github.com/darkanakin41/atelier-ai/compare/v2.3.1...v2.3.2) (2026-08-22)

### Bug Fixes

* **sidebar:** make collapsed rail scrollable and surface blocked/rollup state ([b575ba3](https://github.com/darkanakin41/atelier-ai/commit/b575ba364b57903b0c517b3e53d7b226ec209e79))
* **sidebar:** reorder badge precedence and align hasExited with all-exited rule ([c6bbe6c](https://github.com/darkanakin41/atelier-ai/commit/c6bbe6c5b8da09359a0561cb206f440c1151047f))

### Documentation

* **changelog:** sync v2.3.1 [skip ci] ([ea365e4](https://github.com/darkanakin41/atelier-ai/commit/ea365e4e6884b5df1f04e3502c408491acb1796b))

## [2.3.1](https://github.com/darkanakin41/atelier-ai/compare/v2.3.0...v2.3.1) (2026-08-22)

### Bug Fixes

* **desktop:** reconcile bell unread badge with session unread state ([cf46ccb](https://github.com/darkanakin41/atelier-ai/commit/cf46ccb06fa3b8b3f1265c0d4ef961c9e592ca4d))

### Documentation

* **changelog:** sync v2.3.0 [skip ci] ([fa2c4e6](https://github.com/darkanakin41/atelier-ai/commit/fa2c4e63c48c0e7387ae48dc5ecce76f63bae68e))

## [2.3.0](https://github.com/darkanakin41/atelier-ai/compare/v2.2.2...v2.3.0) (2026-08-22)

### Features

* **desktop:** reflect blocked and unread state on the tray icon and taskbar badge ([6291d62](https://github.com/darkanakin41/atelier-ai/commit/6291d624f6928eb3221c8caaf77674ee5a6323ae))

### Documentation

* **changelog:** sync v2.2.2 [skip ci] ([727b507](https://github.com/darkanakin41/atelier-ai/commit/727b507be76d052e8199aeee9f5923aa3feb5aa3))

## [2.2.2](https://github.com/darkanakin41/atelier-ai/compare/v2.2.1...v2.2.2) (2026-08-22)

### Bug Fixes

* **desktop:** restore terminal focus when the Project screen closes ([cf8482b](https://github.com/darkanakin41/atelier-ai/commit/cf8482bc3d219eee3a1cfc6b644fedd4535d0cec))

### Documentation

* **changelog:** sync v2.2.1 [skip ci] ([c2ba860](https://github.com/darkanakin41/atelier-ai/commit/c2ba86031318317b2c1d5d8f4b8057890e9de1dd))

## [2.2.1](https://github.com/darkanakin41/atelier-ai/compare/v2.2.0...v2.2.1) (2026-08-22)

### Bug Fixes

* **desktop:** keep the active workspace mounted behind the Dashboard overlay ([bc4f8df](https://github.com/darkanakin41/atelier-ai/commit/bc4f8df4a5972fcc916d1e097f0993fee50ca550))

### Documentation

* **changelog:** sync v2.2.0 [skip ci] ([e4bef55](https://github.com/darkanakin41/atelier-ai/commit/e4bef555daca665cc8104cdf66442cbd061abcd6))

## [2.2.0](https://github.com/darkanakin41/atelier-ai/compare/v2.1.8...v2.2.0) (2026-08-22)

### Features

* **desktop:** show a Project > Workspace > Session breadcrumb in the toolbar ([b608c3c](https://github.com/darkanakin41/atelier-ai/commit/b608c3c796c6b1a3b600be48edc706916928a7cd))

### Documentation

* **changelog:** sync v2.1.8 [skip ci] ([74c864e](https://github.com/darkanakin41/atelier-ai/commit/74c864e44e0c2bf88a08bde27c09f0bf17c4bb42))

## [2.1.8](https://github.com/darkanakin41/atelier-ai/compare/v2.1.7...v2.1.8) (2026-08-22)

### Bug Fixes

* **settings:** add Preview browser executable row ([8582abc](https://github.com/darkanakin41/atelier-ai/commit/8582abcc9cb95913d2c3b7449be48a5707780a19))

### Documentation

* **changelog:** sync v2.1.7 [skip ci] ([3b86586](https://github.com/darkanakin41/atelier-ai/commit/3b86586491ff2a356b7a147faaccdfc5b8d62621))

## [2.1.7](https://github.com/darkanakin41/atelier-ai/compare/v2.1.6...v2.1.7) (2026-08-22)

### Bug Fixes

* **accounts:** warn on first account switch and treat idle/done PTYs as live ([77dd009](https://github.com/darkanakin41/atelier-ai/commit/77dd009188736924dda6065cf9b69512167425a8))
* **projects:** warn before removing a folder still used by workspaces ([989f7bc](https://github.com/darkanakin41/atelier-ai/commit/989f7bc62e8566058ebb0363bb1d13c70f0087f8))

### Documentation

* **changelog:** sync v2.1.6 [skip ci] ([688cbb4](https://github.com/darkanakin41/atelier-ai/commit/688cbb47cd336dd6bcbd3685b862adc06b4e1da3))

## [2.1.6](https://github.com/darkanakin41/atelier-ai/compare/v2.1.5...v2.1.6) (2026-08-22)

### Bug Fixes

* **shortcuts:** add keyboard/palette entry to jump to blocked agents ([51abf1e](https://github.com/darkanakin41/atelier-ai/commit/51abf1e68f4c0f7362ae07394e867e3a129450e2))

### Documentation

* **changelog:** sync v2.1.5 [skip ci] ([9b26182](https://github.com/darkanakin41/atelier-ai/commit/9b26182d79599a400ce8d60ae53952dbdbc7f5b5))

## [2.1.5](https://github.com/darkanakin41/atelier-ai/compare/v2.1.4...v2.1.5) (2026-08-22)

### Bug Fixes

* **desktop:** confirm and toast project delete and SSH host removal ([e4a2626](https://github.com/darkanakin41/atelier-ai/commit/e4a26267dd6f4248a64649e75903ad6f2ba2d675))
* **desktop:** delete orphan account when Add-account dialog closes mid-login ([0957476](https://github.com/darkanakin41/atelier-ai/commit/095747669744ffc2a7e627f33909a7a75052c225))

### Documentation

* **changelog:** sync v2.1.4 [skip ci] ([989eb6f](https://github.com/darkanakin41/atelier-ai/commit/989eb6fb1e6f7c8d94abc01f57b43a42781b0a33))

## [2.1.4](https://github.com/darkanakin41/atelier-ai/compare/v2.1.3...v2.1.4) (2026-08-22)

### Bug Fixes

* **desktop:** confirm managed account deletion and surface delete errors ([2d5eaf1](https://github.com/darkanakin41/atelier-ai/commit/2d5eaf1c08a0e6602174ae30715c81909bc2839c))

### Documentation

* **changelog:** sync v2.1.3 [skip ci] ([5fae46b](https://github.com/darkanakin41/atelier-ai/commit/5fae46b6f013417090256673b9ff35d29cbf75e6))

## [2.1.3](https://github.com/darkanakin41/atelier-ai/compare/v2.1.2...v2.1.3) (2026-08-21)

### Bug Fixes

* **desktop:** anchor dev-server detection on ready markers and confirm listening ([824f026](https://github.com/darkanakin41/atelier-ai/commit/824f0260d93e151b447869f057a245dc74ae7402))

### Documentation

* **changelog:** sync v2.1.2 [skip ci] ([e538a32](https://github.com/darkanakin41/atelier-ai/commit/e538a3247b6cb0557bb389415b09abf07390b972))

## [2.1.2](https://github.com/darkanakin41/atelier-ai/compare/v2.1.1...v2.1.2) (2026-08-21)

### Bug Fixes

* **desktop:** poll the rate-limit warning instead of fetching it once ([4f12b0f](https://github.com/darkanakin41/atelier-ai/commit/4f12b0fa5b3fe2d77795a61d09567b0db5ef9c76))
* **desktop:** reveal collapsed panel from the preview toast ([e8aa30a](https://github.com/darkanakin41/atelier-ai/commit/e8aa30aef440f4a37952932892034956b5af5072))
* **desktop:** wire sidebar first-run CTA to a real folder-open action ([df3ba68](https://github.com/darkanakin41/atelier-ai/commit/df3ba68c851912263384ac0373272da2bd7058dd))

### Documentation

* **changelog:** sync v2.1.1 [skip ci] ([c1a301c](https://github.com/darkanakin41/atelier-ai/commit/c1a301ca45a34a29c925075fbb981621d9020eb7))

## [2.1.1](https://github.com/darkanakin41/atelier-ai/compare/v2.1.0...v2.1.1) (2026-08-21)

### Bug Fixes

* **desktop:** notify on session exit in every workspace ([701df10](https://github.com/darkanakin41/atelier-ai/commit/701df1055d2f2f3128be2c79c2410f85b01335f1))

### Documentation

* **changelog:** sync v2.1.0 [skip ci] ([8f7b100](https://github.com/darkanakin41/atelier-ai/commit/8f7b1004a3325d4e77a16179877f91f52f9fdf47))

## [2.1.0](https://github.com/darkanakin41/atelier-ai/compare/v2.0.21...v2.1.0) (2026-08-21)

### Features

* **observability:** send Rust and React errors to Sentry ([3bc4bb0](https://github.com/darkanakin41/atelier-ai/commit/3bc4bb0a05bd1c2ff57dbae75fbb2ce9c1a41b8b))

### Documentation

* **changelog:** sync v2.0.21 [skip ci] ([6744a8e](https://github.com/darkanakin41/atelier-ai/commit/6744a8ea83e0b80186c1f60a2215713c129fefe0))

## [2.0.21](https://github.com/darkanakin41/atelier-ai/compare/v2.0.20...v2.0.21) (2026-08-21)

### Bug Fixes

* **desktop:** route command palette agent launch through account-switch guard ([550f9d9](https://github.com/darkanakin41/atelier-ai/commit/550f9d9d271a162469785353218a77449d4f096a))

### Documentation

* **changelog:** sync v2.0.20 [skip ci] ([2cc3cb5](https://github.com/darkanakin41/atelier-ai/commit/2cc3cb58f319c4ae7a52f9bc1a516e0e9d782d5a))

## [2.0.20](https://github.com/darkanakin41/atelier-ai/compare/v2.0.19...v2.0.20) (2026-08-21)

### Bug Fixes

* **desktop:** make the Launch button start a session ([8efe41f](https://github.com/darkanakin41/atelier-ai/commit/8efe41fd6551391bf26f6e0a2c4abf6c19401277))
* **desktop:** send showIgnored camelCase to local_read_dir command ([1c8e246](https://github.com/darkanakin41/atelier-ai/commit/1c8e2464bc6ba56bbc9477d9d63a3360b69527ac))

### Documentation

* **changelog:** sync v2.0.19 [skip ci] ([6787057](https://github.com/darkanakin41/atelier-ai/commit/6787057ee6a080895b0bfe2f1b3a78e9ce072d81))

## [2.0.19](https://github.com/darkanakin41/atelier-ai/compare/v2.0.18...v2.0.19) (2026-08-21)

### Bug Fixes

* **desktop:** default agent panes to horizontal splits and warn on tiny panes ([de077fe](https://github.com/darkanakin41/atelier-ai/commit/de077feb7edf888595686fdcb12878ae8f54db26))

### Documentation

* **changelog:** sync v2.0.18 [skip ci] ([0b164a9](https://github.com/darkanakin41/atelier-ai/commit/0b164a90d93e3d99d450897341ff6447443b797c))

## [2.0.18](https://github.com/darkanakin41/atelier-ai/compare/v2.0.17...v2.0.18) (2026-08-21)

### Bug Fixes

* **workspaces:** resolve launch defaults for splitPane agent sessions ([38ad6ee](https://github.com/darkanakin41/atelier-ai/commit/38ad6ee5891a9ff7fa20350dfe739ad76a9579d5))

### Documentation

* **changelog:** sync v2.0.17 [skip ci] ([6b4b965](https://github.com/darkanakin41/atelier-ai/commit/6b4b965bdbbdf3cdab900a2869c65bfa0184f7da))

## [2.0.17](https://github.com/darkanakin41/atelier-ai/compare/v2.0.16...v2.0.17) (2026-08-21)

### Bug Fixes

* **a11y:** add aria-expanded and aria-controls to disclosure toggles ([2ff31af](https://github.com/darkanakin41/atelier-ai/commit/2ff31af286309661b6f6de1e054383211e75821e))
* **explorer:** filter .git and gitignored entries from directory listings ([118808c](https://github.com/darkanakin41/atelier-ai/commit/118808c8ddbd5eb1c57c91c466b23cdbaf2d94d8))

### Documentation

* **changelog:** sync v2.0.16 [skip ci] ([bb5530a](https://github.com/darkanakin41/atelier-ai/commit/bb5530a589d3f260b9558527649fa1e3906f8aa5))

## [2.0.16](https://github.com/darkanakin41/atelier-ai/compare/v2.0.15...v2.0.16) (2026-08-21)

### Bug Fixes

* **explorer:** compare selection by absolute path, not filename suffix ([ed07159](https://github.com/darkanakin41/atelier-ai/commit/ed071591c900c8e1a58d8adf0a57fd88ed42d8c2))

### Documentation

* **changelog:** sync v2.0.15 [skip ci] ([fe189b5](https://github.com/darkanakin41/atelier-ai/commit/fe189b52b83329aecd2f563330f97ff5b2cde3b0))

## [2.0.15](https://github.com/darkanakin41/atelier-ai/compare/v2.0.14...v2.0.15) (2026-08-21)

### Bug Fixes

* **a11y:** announce and focus the PermissionGate when an agent is blocked ([4426824](https://github.com/darkanakin41/atelier-ai/commit/44268249326727174011d739f057cf9feb0748fe))
* **a11y:** bring sub-24px icon controls up to WCAG 2.5.8 minimum ([fa303eb](https://github.com/darkanakin41/atelier-ai/commit/fa303eb852e0b5642f393008edb89c0e6a643025))
* **files-tab:** stop auto-navigating to arbitrary git-status path ([cfa0606](https://github.com/darkanakin41/atelier-ai/commit/cfa0606baf7562c4dbcf97327ad460a96c0f340f))

### Documentation

* **changelog:** sync v2.0.14 [skip ci] ([de018f0](https://github.com/darkanakin41/atelier-ai/commit/de018f0652edfa6bff517f6ca028fa5e002bccdb))

## [2.0.14](https://github.com/darkanakin41/atelier-ai/compare/v2.0.13...v2.0.14) (2026-08-21)

### Bug Fixes

* **shortcuts:** stop global Escape/? handler stealing focus from open overlays ([e618fdc](https://github.com/darkanakin41/atelier-ai/commit/e618fdc55225056a3c6d7485d0d10614ffe01aa6))

### Documentation

* **changelog:** sync v2.0.13 [skip ci] ([0bf4863](https://github.com/darkanakin41/atelier-ai/commit/0bf4863ea20b705ad7b84bc7cef581a49ac796b1))

## [2.0.13](https://github.com/darkanakin41/atelier-ai/compare/v2.0.12...v2.0.13) (2026-08-21)

### Bug Fixes

* **a11y:** add heading hierarchy and label aside landmarks (WCAG 1.3.1) ([325c32c](https://github.com/darkanakin41/atelier-ai/commit/325c32c1d78275b1d719f9692d6c8f804c38f01d))
* **a11y:** honour prefers-reduced-motion for JS-set stagger delays ([6af087f](https://github.com/darkanakin41/atelier-ai/commit/6af087ff2eefbf6b9aa6289be17dd96f30124d68))
* **a11y:** replace title-only tooltips with a focusable Tooltip primitive ([e00d302](https://github.com/darkanakin41/atelier-ai/commit/e00d302bbdb1649635415ee257466f88dd44292b))
* **a11y:** wire command palette input as a combobox over its listbox ([636db8d](https://github.com/darkanakin41/atelier-ai/commit/636db8d8831664bf7f7db61a19973553ebf307a8))
* **desktop:** surface loading and error states in ManagedAccountsSection ([2296d7c](https://github.com/darkanakin41/atelier-ai/commit/2296d7c754385b6b7593ed6c9ee12444d413334b))

### Documentation

* **changelog:** sync v2.0.12 [skip ci] ([e338af5](https://github.com/darkanakin41/atelier-ai/commit/e338af5980661078de6aa1c24d068ea93d503fa7))

## [2.0.12](https://github.com/darkanakin41/atelier-ai/compare/v2.0.11...v2.0.12) (2026-08-21)

### Bug Fixes

* **a11y:** associate MACHINE/FOLDER select triggers with their labels ([a53d2e3](https://github.com/darkanakin41/atelier-ai/commit/a53d2e39a0ff8ffa78875a1417f8d6419bf1e62c))

### Documentation

* **changelog:** sync v2.0.11 [skip ci] ([889f7f8](https://github.com/darkanakin41/atelier-ai/commit/889f7f8f51ef7ea3b58efbb571a4fc3217152cb6))

## [2.0.11](https://github.com/darkanakin41/atelier-ai/compare/v2.0.10...v2.0.11) (2026-08-21)

### Bug Fixes

* **atoms:** require EmptyState title so contentless states can't slip in ([048be27](https://github.com/darkanakin41/atelier-ai/commit/048be276d26e30857a57603109d7c1e3fed98f9d))

### Documentation

* **changelog:** sync v2.0.10 [skip ci] ([8df1888](https://github.com/darkanakin41/atelier-ai/commit/8df1888f4ca3e48ca1b73cc447f0a6e0705f1852))

## [2.0.10](https://github.com/darkanakin41/atelier-ai/compare/v2.0.9...v2.0.10) (2026-08-21)

### Bug Fixes

* **a11y:** remove remaining colour-only state signals (WCAG 1.4.1) ([ed789ce](https://github.com/darkanakin41/atelier-ai/commit/ed789ce495c671bec8ae3c75b9bc4609c051a9e3))

### Documentation

* **changelog:** sync v2.0.9 [skip ci] ([10ec61b](https://github.com/darkanakin41/atelier-ai/commit/10ec61bae5cb923e77cce838615a8f469aaab14a))

## [2.0.9](https://github.com/darkanakin41/atelier-ai/compare/v2.0.8...v2.0.9) (2026-08-21)

### Bug Fixes

* **a11y:** make SortableHeader accessible and align numeric columns ([d8ca17a](https://github.com/darkanakin41/atelier-ai/commit/d8ca17a4366d1758694d289f1138e5b4c0c9d92d))
* **a11y:** route icon-only buttons through IconButton with required label ([3885168](https://github.com/darkanakin41/atelier-ai/commit/3885168a85a7871d8c497bdb348fdcbd7848e991))

### Documentation

* **changelog:** sync v2.0.8 [skip ci] ([d0182fb](https://github.com/darkanakin41/atelier-ai/commit/d0182fbdb1d75be61986fec65d83f52a26516244))

## [2.0.8](https://github.com/darkanakin41/atelier-ai/compare/v2.0.7...v2.0.8) (2026-08-21)

### Documentation

* **changelog:** sync v2.0.7 [skip ci] ([eada184](https://github.com/darkanakin41/atelier-ai/commit/eada18407ede685ed4d22e2646ff5bf6f3540232))

### Code Refactors

* **design:** register a real type scale, collapse 11 accidental font sizes ([c656a58](https://github.com/darkanakin41/atelier-ai/commit/c656a58a335b5b0af7069c3f7bc3243a016ee096))

## [2.0.7](https://github.com/darkanakin41/atelier-ai/compare/v2.0.6...v2.0.7) (2026-08-21)

### Documentation

* **changelog:** sync v2.0.6 [skip ci] ([b8ae5e7](https://github.com/darkanakin41/atelier-ai/commit/b8ae5e7750c7249462c1caeb3a99c203bb2b827f))

### Code Refactors

* **ui:** unify badge/pill/chip geometry into a Chip atom ([eec6af8](https://github.com/darkanakin41/atelier-ai/commit/eec6af8f6bd74413eb3cecb916ddfa344b0972cd))

## [2.0.6](https://github.com/darkanakin41/atelier-ai/compare/v2.0.5...v2.0.6) (2026-08-21)

### Documentation

* **changelog:** sync v2.0.5 [skip ci] ([258d67f](https://github.com/darkanakin41/atelier-ai/commit/258d67f14c7184b052165988a6080d614a12079b))

### Code Refactors

* **ui:** extract Eyebrow atom, consolidate 12 competing uppercase-label recipes ([5f7733a](https://github.com/darkanakin41/atelier-ai/commit/5f7733a7036f42a7d8d90bd3dd17589b406060fe))

## [2.0.5](https://github.com/darkanakin41/atelier-ai/compare/v2.0.4...v2.0.5) (2026-08-21)

### Bug Fixes

* recognize Allow/Deny permission dialogs in PermissionGate ([a35747e](https://github.com/darkanakin41/atelier-ai/commit/a35747ee08c37c80826485747a0977dcc51db3bb))

### Documentation

* **changelog:** sync v2.0.4 [skip ci] ([915e225](https://github.com/darkanakin41/atelier-ai/commit/915e225f04ba5d072a63bf157dae164162cbc3a3))

### Code Refactors

* **desktop:** consolidate status dots onto StatusDot ([0cfaa01](https://github.com/darkanakin41/atelier-ai/commit/0cfaa0168594a6ef841a71880e17123302062524))

## [2.0.4](https://github.com/darkanakin41/atelier-ai/compare/v2.0.3...v2.0.4) (2026-08-21)

### Documentation

* **changelog:** sync v2.0.3 [skip ci] ([8c7e5c5](https://github.com/darkanakin41/atelier-ai/commit/8c7e5c5a9abf1653aaec90abd2839c74c34a2752))

### Code Refactors

* **design:** define a surface scale and migrate ad-hoc alpha classes ([684ec1f](https://github.com/darkanakin41/atelier-ai/commit/684ec1fe0be71054038cdd02d3cdb412dfe2e588))

## [2.0.3](https://github.com/darkanakin41/atelier-ai/compare/v2.0.2...v2.0.3) (2026-08-21)

### Documentation

* **changelog:** sync v2.0.2 [skip ci] ([905b0e9](https://github.com/darkanakin41/atelier-ai/commit/905b0e9389cd8db7992b2ea3598597eccf070f5b))

### Code Refactors

* **desktop:** extract InlineBanner molecule for the four duplicated top-banners ([13bbd0a](https://github.com/darkanakin41/atelier-ai/commit/13bbd0aaa500daa4432cbf3800f5a61f80bb394e))

## [2.0.2](https://github.com/darkanakin41/atelier-ai/compare/v2.0.1...v2.0.2) (2026-08-21)

### Bug Fixes

* **ui:** remove dead WorkspaceTypeIcon component ([10dbeeb](https://github.com/darkanakin41/atelier-ai/commit/10dbeebb9312700679eca33a4a19838aa6dc4f70))

### Documentation

* **changelog:** sync v2.0.1 [skip ci] ([c07b561](https://github.com/darkanakin41/atelier-ai/commit/c07b5614f61ab76f66d758eafe9101b7fae99db7))

### Miscellaneous Chores

* delete unwired session-context subsystem ([4059d7c](https://github.com/darkanakin41/atelier-ai/commit/4059d7c3440039077cecf67f919a12bb80524ea5))
* remove dead FirstRunHint component ([0a04450](https://github.com/darkanakin41/atelier-ai/commit/0a04450eaefaa9e2ef0d8b58a13e202a0d2f8027))

## [2.0.1](https://github.com/darkanakin41/atelier-ai/compare/v2.0.0...v2.0.1) (2026-08-21)

### Bug Fixes

* **design:** repair the token foundation and migrate every call site ([1aeca99](https://github.com/darkanakin41/atelier-ai/commit/1aeca99bfcbee913124f53581577d9c1767ee697))

### Documentation

* **changelog:** sync v2.0.0 [skip ci] ([ded171d](https://github.com/darkanakin41/atelier-ai/commit/ded171d9218e342a6d3d34cf7b670a425c48cd4e))

## [2.0.0](https://github.com/darkanakin41/atelier-ai/compare/v1.122.3...v2.0.0) (2026-08-20)

### ⚠ BREAKING CHANGES

* **v2:** full v2 rework in progress

### Features

* **v2:** rework the UI, remove backend, add first-class Projects ([ed5cf5c](https://github.com/darkanakin41/atelier-ai/commit/ed5cf5c069dd1905cb6df311d53fb9e86082da16))

### Documentation

* **changelog:** sync v1.122.3 [skip ci] ([970ca12](https://github.com/darkanakin41/atelier-ai/commit/970ca1231cd4be16fbe1e2e034f0985e0e68de06))

## [1.122.3](https://github.com/darkanakin41/atelier-ai/compare/v1.122.2...v1.122.3) (2026-08-07)

## [1.122.2](https://github.com/darkanakin41/atelier-ai/compare/v1.122.1...v1.122.2) (2026-07-28)

## [1.122.1](https://github.com/darkanakin41/atelier-ai/compare/v1.122.0...v1.122.1) (2026-07-28)

## [1.122.0](https://github.com/darkanakin41/atelier-ai/compare/v1.121.0...v1.122.0) (2026-07-27)

## [1.121.0](https://github.com/darkanakin41/atelier-ai/compare/v1.120.0...v1.121.0) (2026-07-27)

## [1.120.0](https://github.com/darkanakin41/atelier-ai/compare/v1.119.0...v1.120.0) (2026-07-27)

## [1.119.0](https://github.com/darkanakin41/atelier-ai/compare/v1.118.2...v1.119.0) (2026-07-27)

## [1.118.2](https://github.com/darkanakin41/atelier-ai/compare/v1.118.1...v1.118.2) (2026-07-27)

## [1.118.1](https://github.com/darkanakin41/atelier-ai/compare/v1.118.0...v1.118.1) (2026-07-27)

## [1.118.0](https://github.com/darkanakin41/atelier-ai/compare/v1.117.0...v1.118.0) (2026-07-24)

## [1.117.0](https://github.com/darkanakin41/atelier-ai/compare/v1.116.2...v1.117.0) (2026-07-24)

## [1.116.2](https://github.com/darkanakin41/atelier-ai/compare/v1.116.1...v1.116.2) (2026-07-24)

## [1.116.1](https://github.com/darkanakin41/atelier-ai/compare/v1.116.0...v1.116.1) (2026-07-24)

## [1.116.0](https://github.com/darkanakin41/atelier-ai/compare/v1.115.0...v1.116.0) (2026-07-23)

## [1.115.0](https://github.com/darkanakin41/atelier-ai/compare/v1.114.0...v1.115.0) (2026-07-23)

## [1.114.0](https://github.com/darkanakin41/atelier-ai/compare/v1.113.0...v1.114.0) (2026-07-23)

## [1.113.0](https://github.com/darkanakin41/atelier-ai/compare/v1.112.0...v1.113.0) (2026-07-23)

## [1.112.0](https://github.com/darkanakin41/atelier-ai/compare/v1.111.0...v1.112.0) (2026-07-23)

## [1.111.0](https://github.com/darkanakin41/atelier-ai/compare/v1.110.1...v1.111.0) (2026-07-23)

## [1.110.1](https://github.com/darkanakin41/atelier-ai/compare/v1.110.0...v1.110.1) (2026-07-23)

## [1.110.0](https://github.com/darkanakin41/atelier-ai/compare/v1.109.2...v1.110.0) (2026-07-23)

## [1.109.2](https://github.com/darkanakin41/atelier-ai/compare/v1.109.1...v1.109.2) (2026-07-23)

## [1.109.1](https://github.com/darkanakin41/atelier-ai/compare/v1.109.0...v1.109.1) (2026-07-23)

## [1.109.0](https://github.com/darkanakin41/atelier-ai/compare/v1.108.1...v1.109.0) (2026-07-23)

## [1.108.1](https://github.com/darkanakin41/atelier-ai/compare/v1.108.0...v1.108.1) (2026-07-22)

## [1.108.0](https://github.com/darkanakin41/atelier-ai/compare/v1.107.2...v1.108.0) (2026-07-22)

## [1.107.2](https://github.com/darkanakin41/atelier-ai/compare/v1.107.1...v1.107.2) (2026-07-22)

## [1.107.1](https://github.com/darkanakin41/atelier-ai/compare/v1.107.0...v1.107.1) (2026-07-22)

## [1.107.0](https://github.com/darkanakin41/atelier-ai/compare/v1.106.1...v1.107.0) (2026-07-22)

## [1.106.1](https://github.com/darkanakin41/atelier-ai/compare/v1.106.0...v1.106.1) (2026-07-22)

## [1.106.0](https://github.com/darkanakin41/atelier-ai/compare/v1.105.0...v1.106.0) (2026-07-21)

## [1.105.0](https://github.com/darkanakin41/atelier-ai/compare/v1.104.0...v1.105.0) (2026-07-21)

## [1.104.0](https://github.com/darkanakin41/atelier-ai/compare/v1.103.0...v1.104.0) (2026-07-21)

## [1.103.0](https://github.com/darkanakin41/atelier-ai/compare/v1.102.0...v1.103.0) (2026-07-21)

## [1.102.0](https://github.com/darkanakin41/atelier-ai/compare/v1.101.1...v1.102.0) (2026-07-21)

## [1.101.1](https://github.com/darkanakin41/atelier-ai/compare/v1.101.0...v1.101.1) (2026-07-20)

## [1.101.0](https://github.com/darkanakin41/atelier-ai/compare/v1.100.1...v1.101.0) (2026-07-20)

## [1.100.1](https://github.com/darkanakin41/atelier-ai/compare/v1.100.0...v1.100.1) (2026-07-20)

## [1.100.0](https://github.com/darkanakin41/atelier-ai/compare/v1.99.3...v1.100.0) (2026-07-20)

## [1.99.3](https://github.com/darkanakin41/atelier-ai/compare/v1.99.2...v1.99.3) (2026-07-20)

## [1.99.2](https://github.com/darkanakin41/atelier-ai/compare/v1.99.1...v1.99.2) (2026-07-18)

## [1.99.1](https://github.com/darkanakin41/atelier-ai/compare/v1.99.0...v1.99.1) (2026-07-17)

## [1.99.0](https://github.com/darkanakin41/atelier-ai/compare/v1.98.1...v1.99.0) (2026-07-17)

## [1.98.1](https://github.com/darkanakin41/atelier-ai/compare/v1.98.0...v1.98.1) (2026-07-17)

## [1.98.0](https://github.com/darkanakin41/atelier-ai/compare/v1.97.1...v1.98.0) (2026-07-17)

## [1.97.1](https://github.com/darkanakin41/atelier-ai/compare/v1.97.0...v1.97.1) (2026-07-17)

## [1.97.0](https://github.com/darkanakin41/atelier-ai/compare/v1.96.0...v1.97.0) (2026-07-17)

## [1.96.0](https://github.com/darkanakin41/atelier-ai/compare/v1.95.2...v1.96.0) (2026-07-17)

## [1.95.2](https://github.com/darkanakin41/atelier-ai/compare/v1.95.1...v1.95.2) (2026-07-17)

## [1.95.1](https://github.com/darkanakin41/atelier-ai/compare/v1.95.0...v1.95.1) (2026-07-16)

## [1.95.0](https://github.com/darkanakin41/atelier-ai/compare/v1.94.0...v1.95.0) (2026-07-16)

## [1.94.0](https://github.com/darkanakin41/atelier-ai/compare/v1.93.1...v1.94.0) (2026-07-16)

## [1.93.1](https://github.com/darkanakin41/atelier-ai/compare/v1.93.0...v1.93.1) (2026-07-16)

## [1.93.0](https://github.com/darkanakin41/atelier-ai/compare/v1.92.3...v1.93.0) (2026-07-16)

## [1.92.3](https://github.com/darkanakin41/atelier-ai/compare/v1.92.2...v1.92.3) (2026-07-15)

## [1.92.2](https://github.com/darkanakin41/atelier-ai/compare/v1.92.1...v1.92.2) (2026-07-15)

## [1.92.0](https://github.com/darkanakin41/atelier-ai/compare/v1.91.0...v1.92.0) (2026-07-15)

## [1.91.0](https://github.com/darkanakin41/atelier-ai/compare/v1.90.0...v1.91.0) (2026-07-15)

## [1.90.0](https://github.com/darkanakin41/atelier-ai/compare/v1.89.0...v1.90.0) (2026-07-15)

## [1.89.0](https://github.com/darkanakin41/atelier-ai/compare/v1.88.3...v1.89.0) (2026-07-15)

## [1.88.3](https://github.com/darkanakin41/atelier-ai/compare/v1.88.2...v1.88.3) (2026-07-14)

## [1.88.2](https://github.com/darkanakin41/atelier-ai/compare/v1.88.1...v1.88.2) (2026-07-14)

## [1.88.1](https://github.com/darkanakin41/atelier-ai/compare/v1.88.0...v1.88.1) (2026-07-14)

## [1.88.0](https://github.com/darkanakin41/atelier-ai/compare/v1.87.0...v1.88.0) (2026-07-14)

## [1.87.0](https://github.com/darkanakin41/atelier-ai/compare/v1.86.0...v1.87.0) (2026-07-13)

## [1.86.0](https://github.com/darkanakin41/atelier-ai/compare/v1.85.0...v1.86.0) (2026-07-13)

## [1.85.0](https://github.com/darkanakin41/atelier-ai/compare/v1.84.0...v1.85.0) (2026-07-13)

## [1.84.0](https://github.com/darkanakin41/atelier-ai/compare/v1.83.2...v1.84.0) (2026-07-12)

## [1.83.2](https://github.com/darkanakin41/atelier-ai/compare/v1.83.1...v1.83.2) (2026-07-10)

## [1.83.1](https://github.com/darkanakin41/atelier-ai/compare/v1.83.0...v1.83.1) (2026-07-10)

## [1.83.0](https://github.com/darkanakin41/atelier-ai/compare/v1.82.1...v1.83.0) (2026-07-10)

## [1.82.1](https://github.com/darkanakin41/atelier-ai/compare/v1.82.0...v1.82.1) (2026-07-10)

## [1.82.0](https://github.com/darkanakin41/atelier-ai/compare/v1.81.0...v1.82.0) (2026-07-10)

## [1.81.0](https://github.com/darkanakin41/atelier-ai/compare/v1.80.0...v1.81.0) (2026-07-10)

## [1.80.0](https://github.com/darkanakin41/atelier-ai/compare/v1.79.0...v1.80.0) (2026-07-10)

## [1.79.0](https://github.com/darkanakin41/atelier-ai/compare/v1.78.0...v1.79.0) (2026-07-09)

## [1.78.0](https://github.com/darkanakin41/atelier-ai/compare/v1.77.1...v1.78.0) (2026-07-09)

## [1.77.1](https://github.com/darkanakin41/atelier-ai/compare/v1.77.0...v1.77.1) (2026-07-09)

## [1.77.0](https://github.com/darkanakin41/atelier-ai/compare/v1.76.0...v1.77.0) (2026-07-09)

## [1.76.0](https://github.com/darkanakin41/atelier-ai/compare/v1.75.1...v1.76.0) (2026-07-09)

## [1.75.1](https://github.com/darkanakin41/atelier-ai/compare/v1.75.0...v1.75.1) (2026-07-09)

## [1.75.0](https://github.com/darkanakin41/atelier-ai/compare/v1.74.0...v1.75.0) (2026-07-08)

## [1.74.0](https://github.com/darkanakin41/atelier-ai/compare/v1.73.3...v1.74.0) (2026-07-08)

## [1.73.3](https://github.com/darkanakin41/atelier-ai/compare/v1.73.2...v1.73.3) (2026-07-08)

## [1.73.2](https://github.com/darkanakin41/atelier-ai/compare/v1.73.1...v1.73.2) (2026-07-08)

## [1.73.1](https://github.com/darkanakin41/atelier-ai/compare/v1.73.0...v1.73.1) (2026-07-08)

## [1.73.0](https://github.com/darkanakin41/atelier-ai/compare/v1.72.0...v1.73.0) (2026-07-08)

## [1.72.0](https://github.com/darkanakin41/atelier-ai/compare/v1.71.1...v1.72.0) (2026-07-08)

## [1.71.1](https://github.com/darkanakin41/atelier-ai/compare/v1.71.0...v1.71.1) (2026-07-08)

## [1.71.0](https://github.com/darkanakin41/atelier-ai/compare/v1.70.2...v1.71.0) (2026-07-08)

## [1.70.2](https://github.com/darkanakin41/atelier-ai/compare/v1.70.1...v1.70.2) (2026-07-08)

## [1.70.1](https://github.com/darkanakin41/atelier-ai/compare/v1.70.0...v1.70.1) (2026-07-08)

## [1.70.0](https://github.com/darkanakin41/atelier-ai/compare/v1.69.2...v1.70.0) (2026-07-08)

## [1.69.2](https://github.com/darkanakin41/atelier-ai/compare/v1.69.1...v1.69.2) (2026-07-08)

## [1.69.1](https://github.com/darkanakin41/atelier-ai/compare/v1.69.0...v1.69.1) (2026-07-08)

## [1.69.0](https://github.com/darkanakin41/atelier-ai/compare/v1.68.1...v1.69.0) (2026-07-07)

## [1.67.0](https://github.com/darkanakin41/atelier-ai/compare/v1.66.9...v1.67.0) (2026-07-03)

## [1.66.9](https://github.com/darkanakin41/atelier-ai/compare/v1.66.8...v1.66.9) (2026-07-03)

## [1.66.8](https://github.com/darkanakin41/atelier-ai/compare/v1.66.7...v1.66.8) (2026-07-01)

## [1.66.7](https://github.com/darkanakin41/atelier-ai/compare/v1.66.6...v1.66.7) (2026-07-01)

## [1.66.6](https://github.com/darkanakin41/atelier-ai/compare/v1.66.5...v1.66.6) (2026-07-01)

## [1.66.5](https://github.com/darkanakin41/atelier-ai/compare/v1.66.4...v1.66.5) (2026-06-25)

### Bug Fixes

* **ssh:** run remote agent in interactive login shell so ssh-agent is sourced ([9fbd0fa](https://github.com/darkanakin41/atelier-ai/commit/9fbd0fad18652376480f5bb2b3e44de98a6bc896))

## [1.66.4](https://github.com/darkanakin41/atelier-ai/compare/v1.66.3...v1.66.4) (2026-06-12)

### Bug Fixes

* **pty:** buffer xterm output emitted before pty_start resolves ([efc29c0](https://github.com/darkanakin41/atelier-ai/commit/efc29c073b68208b2061a0e44b5fac3ee8aa7858))

## [1.66.3](https://github.com/darkanakin41/atelier-ai/compare/v1.66.2...v1.66.3) (2026-06-12)

### Bug Fixes

* **pty:** forward disposed-mount data to live terminal under StrictMode ([5e22e98](https://github.com/darkanakin41/atelier-ai/commit/5e22e989926641ac134acd4e36c77f8fc399b758))

## [1.66.2](https://github.com/darkanakin41/atelier-ai/compare/v1.66.1...v1.66.2) (2026-06-12)

### Bug Fixes

* **pty:** show exit events before start() resolves; add SSH ConnectTimeout ([86349df](https://github.com/darkanakin41/atelier-ai/commit/86349df25cb89a3de0683b769ecd55af1f944820))

## [1.66.1](https://github.com/darkanakin41/atelier-ai/compare/v1.66.0...v1.66.1) (2026-06-11)

### Bug Fixes

* status bar fix + preview ([de8c33a](https://github.com/darkanakin41/atelier-ai/commit/de8c33a6519f7bf741643885d8995637a994c451))

### Documentation

* add web preview implementation plan ([6c06484](https://github.com/darkanakin41/atelier-ai/commit/6c06484e07f7231a25dbd35b77637df53bff0b4d))
* add web preview pane design spec ([b31d83b](https://github.com/darkanakin41/atelier-ai/commit/b31d83b4e20116cd23512491360211a5a631d5b6))

## [1.66.0](https://github.com/darkanakin41/atelier-ai/compare/v1.65.1...v1.66.0) (2026-06-11)

### Features

* **ui:** UI/UX overhaul — animations, confirmations, sidebar badges, StatusBar, pane nav ([e2f0877](https://github.com/darkanakin41/atelier-ai/commit/e2f0877f12bb0792933286778393f442a75a63a3))

## [1.65.1](https://github.com/darkanakin41/atelier-ai/compare/v1.65.0...v1.65.1) (2026-06-10)

### Bug Fixes

* **preview:** preview tab shows nothing (race condition, error surface, stale URL input) ([f5f1ac8](https://github.com/darkanakin41/atelier-ai/commit/f5f1ac8aceedb8841ee70f4e36446a1c6d95e9bf))

## [1.65.0](https://github.com/darkanakin41/atelier-ai/compare/v1.64.2...v1.65.0) (2026-06-10)

### Features

* **pane:** keyboard resize mode for pane dividers (h/j/k/l, esc) ([a32ec8a](https://github.com/darkanakin41/atelier-ai/commit/a32ec8a1d0daf5a568d66d7c90fcd3ebeb79c84e))
* **session:** mark unread / flag for follow-up ([765608f](https://github.com/darkanakin41/atelier-ai/commit/765608f17427cc135ba472b5ec6c4859ce52bd0b))

## [1.64.2](https://github.com/darkanakin41/atelier-ai/compare/v1.64.1...v1.64.2) (2026-06-09)

### Bug Fixes

* **pane:** suppress drag while SessionPane is fullscreen ([1b9a97b](https://github.com/darkanakin41/atelier-ai/commit/1b9a97bbb32f7776cb0d4522b0253502b67d2b51))

## [1.64.1](https://github.com/darkanakin41/atelier-ai/compare/v1.64.0...v1.64.1) (2026-06-09)

### Bug Fixes

* **desktop:** cleanup follow-ups from the agent launch controls ([a19f839](https://github.com/darkanakin41/atelier-ai/commit/a19f839a2cd690926c5ab958df1e17fb9cee1a6b))

## [1.64.0](https://github.com/darkanakin41/atelier-ai/compare/v1.63.0...v1.64.0) (2026-06-09)

### Features

* **workspace:** web preview pane — auto-detect dev server and preview in-app ([323f639](https://github.com/darkanakin41/atelier-ai/commit/323f63992a2cd4b3007f5bdb9a5f5aabbd8d0a8d))

## [1.63.0](https://github.com/darkanakin41/atelier-ai/compare/v1.62.0...v1.63.0) (2026-06-09)

### Features

* **sidebar:** add board type indicator to workspace lists ([11dd7a5](https://github.com/darkanakin41/atelier-ai/commit/11dd7a581ad400add96cf2834f31660e8c410983))

## [1.62.0](https://github.com/darkanakin41/atelier-ai/compare/v1.61.0...v1.62.0) (2026-06-09)

### Features

* **boards:** record boards in recent history when opened ([e16c52b](https://github.com/darkanakin41/atelier-ai/commit/e16c52b8d46fb44ccda98d6d2a9cd05a5e040781))

### Tests

* **boards:** add missing tests and fix ghost board UX ([4a016e4](https://github.com/darkanakin41/atelier-ai/commit/4a016e4fadf02d5bbf35ca387429ae7b56d2e431))

## [1.61.0](https://github.com/darkanakin41/atelier-ai/compare/v1.60.0...v1.61.0) (2026-06-09)

### Features

* **board:** add Ticket Number / Ticket Key search field ([6f987e1](https://github.com/darkanakin41/atelier-ai/commit/6f987e15655359dc653c09286727f09c6c679d31))

## [1.60.0](https://github.com/darkanakin41/atelier-ai/compare/v1.59.0...v1.60.0) (2026-06-09)

### Features

* **backend:** convert connector interface and Jira connector to single-page pagination ([48aab01](https://github.com/darkanakin41/atelier-ai/commit/48aab0190f5afc1b2cb241cfc38c622ba5190022))
* **backend:** forward pageToken from route to connector ([27b7d2c](https://github.com/darkanakin41/atelier-ai/commit/27b7d2c526d8e63379517b46e09f9e2d79c7ce27))
* **desktop:** add infinite scroll to BoardView ([e883b18](https://github.com/darkanakin41/atelier-ai/commit/e883b18d734cb7e5175b9eda0acea8da8e3dbbef))
* **desktop:** add pageToken to backendClient.listTickets ([54ec17f](https://github.com/darkanakin41/atelier-ai/commit/54ec17f8da0e8bdcddf5e27f88ab12f337a21f98))
* **shared:** add pageToken to ListTicketsRequest, add ListTicketsResponse type ([c4943b0](https://github.com/darkanakin41/atelier-ai/commit/c4943b0cdf8a6af78aefac634bcbaf787831185e))

### Bug Fixes

* **backend:** move empty-JQL guard to validateQuery so it surfaces as 400 ([71fd5e8](https://github.com/darkanakin41/atelier-ai/commit/71fd5e812d540f7065f033ee1eb146aa0de99757))
* **backend:** use Zod parse in GitLab connector, assert isLast in test ([ee07bac](https://github.com/darkanakin41/atelier-ai/commit/ee07bacad27b62f438848e7451ad2f2974c5173f))
* **desktop:** add accessibility attrs to loadingMore/errorMore strips, add auto-trigger test ([2c0efee](https://github.com/darkanakin41/atelier-ai/commit/2c0efeea1f5bee3768db944b19fd11b23c438435))
* **desktop:** restore page-1 effect cleanup, move ListStatus to module scope ([4e6e621](https://github.com/darkanakin41/atelier-ai/commit/4e6e621ad1c03607cdb981581e3f0e2df3502dd1))
* **desktop:** use [isLast]-only deps for IntersectionObserver, initialize isLast: true ([fa1389b](https://github.com/darkanakin41/atelier-ai/commit/fa1389bc3e07a1988d80107c4741d4e8a16ef597))
* **desktop:** use strict undefined check for pageToken spread ([794c62e](https://github.com/darkanakin41/atelier-ai/commit/794c62e360725e6e0a8307e0514d844e251af605))

### Tests

* **backend:** assert response body in pageToken forwarding test ([a4941ba](https://github.com/darkanakin41/atelier-ai/commit/a4941ba5adee5606c5aec97983c33a4cde97ef36))
* **shared:** add missing rejection and nullish coverage for board schemas ([c28270b](https://github.com/darkanakin41/atelier-ai/commit/c28270bf1b854c63179ccea0de9b81810eff36a7))

## [1.59.0](https://github.com/darkanakin41/atelier-ai/compare/v1.58.0...v1.59.0) (2026-06-08)

### Features

* **#94:** extend ConnectionContext with email, pass through in routes ([cf090ee](https://github.com/darkanakin41/atelier-ai/commit/cf090ee378d6036193376b48d9719bf20a550bdd))

### Bug Fixes

* **jira:** switch listTickets to POST /search/jql, cursor-based pagination ([37c8298](https://github.com/darkanakin41/atelier-ai/commit/37c8298d9a4c30feb42f41f8c52bf3073bea9005))

### Documentation

* add infinite scroll design spec ([ac19215](https://github.com/darkanakin41/atelier-ai/commit/ac19215682bd988657c58cedf12de5e230e0bbbd))
* Jira Cloud integration design spec ([b882db7](https://github.com/darkanakin41/atelier-ai/commit/b882db700b1669650b49214c025b3830e7d34f7c))
* Jira Cloud integration implementation plan ([a90cf44](https://github.com/darkanakin41/atelier-ai/commit/a90cf446e28e2a0d4758ffea2bedbb9678abceec))

## [1.58.0](https://github.com/darkanakin41/atelier-ai/compare/v1.57.0...v1.58.0) (2026-06-08)

### Features

* **#ui/#94:** rework Board Space screen + extend ConnectionContext with email for Jira ([a99f388](https://github.com/darkanakin41/atelier-ai/commit/a99f388c1b3135c29176df40cc1e7d9ac788e668))

## [1.57.0](https://github.com/darkanakin41/atelier-ai/compare/v1.56.1...v1.57.0) (2026-06-08)

### Features

* **#94:** Jira Cloud integration ([3d08b94](https://github.com/darkanakin41/atelier-ai/commit/3d08b941635c01a092b161e08b4bd93175983b04))

## [1.56.1](https://github.com/darkanakin41/atelier-ai/compare/v1.56.0...v1.56.1) (2026-06-08)

### Bug Fixes

* **#80:** hide workbench-only controls on board spaces ([1dbff0b](https://github.com/darkanakin41/atelier-ai/commit/1dbff0bbf69e9c69e8c29a0ba537cd3a682a6466))

## [1.56.0](https://github.com/darkanakin41/atelier-ai/compare/v1.55.0...v1.56.0) (2026-06-08)

### Features

* **#89:** richer ticket detail — markdown, colored status/labels, metadata ([3c92466](https://github.com/darkanakin41/atelier-ai/commit/3c9246673d9689108c6b323764226a73a7966c32))

## [1.55.0](https://github.com/darkanakin41/atelier-ai/compare/v1.54.0...v1.55.0) (2026-06-08)

### Features

* **#88:** show required read_api scope in the Integrations form ([a8c18b3](https://github.com/darkanakin41/atelier-ai/commit/a8c18b31b6909162484152ae0f48b6444684d647))

## [1.54.0](https://github.com/darkanakin41/atelier-ai/compare/v1.53.0...v1.54.0) (2026-06-08)

### Features

* **#87:** Integrations settings tab + Board Spaces docs ([248bdb9](https://github.com/darkanakin41/atelier-ai/commit/248bdb97a32c00b42d5591ddfcd4901cabe0df79))

## [1.53.0](https://github.com/darkanakin41/atelier-ai/compare/v1.52.0...v1.53.0) (2026-06-08)

### Features

* **#86:** New Space type tab (Workbench | Board) + draft-board wiring ([fcb5527](https://github.com/darkanakin41/atelier-ai/commit/fcb5527ffe37fa2b0fe375869ffb5971136427b4))

## [1.52.0](https://github.com/darkanakin41/atelier-ai/compare/v1.51.0...v1.52.0) (2026-06-08)

### Features

* **#85:** send-to-agent — TICKET.md composer + initialPrompt launch path ([89c4f91](https://github.com/darkanakin41/atelier-ai/commit/89c4f910e0c8e856c0ff5c2143ffe8087e76c50c))

## [1.51.0](https://github.com/darkanakin41/atelier-ai/compare/v1.50.0...v1.51.0) (2026-06-08)

### Features

* **#84:** BoardView, GitLabBoardForm, and center-pane render switch ([03c2a82](https://github.com/darkanakin41/atelier-ai/commit/03c2a82b2ad66d4e9c56cfec549d15663971d73f))

## [1.50.0](https://github.com/darkanakin41/atelier-ai/compare/v1.49.0...v1.50.0) (2026-06-08)

### Features

* **#83:** board space type discriminator, migration, and actions ([c2baba4](https://github.com/darkanakin41/atelier-ai/commit/c2baba4a970687782f82ebd553e848530444cdf1))

## [1.49.0](https://github.com/darkanakin41/atelier-ai/compare/v1.48.0...v1.49.0) (2026-06-08)

### Features

* **#82:** backend connections store, GitLab connector, and ticket routes ([a1ef23d](https://github.com/darkanakin41/atelier-ai/commit/a1ef23d03fd87077e090a44303cfd0f396f5a5bb))

## [1.48.0](https://github.com/darkanakin41/atelier-ai/compare/v1.47.0...v1.48.0) (2026-06-08)

### Features

* **#81:** shared Ticket, Connection, and board request types ([b1f91d8](https://github.com/darkanakin41/atelier-ai/commit/b1f91d882ac58ece22d2c6b36608180277679c91))

## [1.47.0](https://github.com/darkanakin41/atelier-ai/compare/v1.46.5...v1.47.0) (2026-06-07)

### Features

* **#39:** Agent launch controls (model / plan mode / flags) ([d46e928](https://github.com/darkanakin41/atelier-ai/commit/d46e928ca6e9e58a8a38174791d6723c6c533374))

## [1.46.5](https://github.com/darkanakin41/atelier-ai/compare/v1.46.4...v1.46.5) (2026-06-07)

### Documentation

* move planning to GitLab milestones, remove phase docs ([bc0a9dc](https://github.com/darkanakin41/atelier-ai/commit/bc0a9dc84ce75855d89d666814ba96cdb6ad79bc))

## [1.46.4](https://github.com/darkanakin41/atelier-ai/compare/v1.46.3...v1.46.4) (2026-06-07)

### Bug Fixes

* **desktop:** remove inert flexGrow prop from SessionPane ([de8518d](https://github.com/darkanakin41/atelier-ai/commit/de8518d379dda2c98a6892aa23577d1ef919c1ff))

## [1.46.3](https://github.com/darkanakin41/atelier-ai/compare/v1.46.2...v1.46.3) (2026-06-07)

### Bug Fixes

* **desktop:** stop split/close from restarting the surviving terminal ([d6c5e88](https://github.com/darkanakin41/atelier-ai/commit/d6c5e88d6461a1806ab2ae0b5315d09d3d2b1831))

### Miscellaneous Chores

* new file ([ff2182e](https://github.com/darkanakin41/atelier-ai/commit/ff2182e284b975fdd0246470c653d6ddd537d668))

## [1.46.2](https://github.com/darkanakin41/atelier-ai/compare/v1.46.1...v1.46.2) (2026-06-07)

### Bug Fixes

* **desktop:** split/session shortcuts firing twice in a focused terminal ([65b77fe](https://github.com/darkanakin41/atelier-ai/commit/65b77fe2592c1e98847cb50d076bb32d7fbd02dc))

## [1.46.1](https://github.com/darkanakin41/atelier-ai/compare/v1.46.0...v1.46.1) (2026-06-07)

### Bug Fixes

* **desktop:** make SessionPane fullscreen escape the pane tile tree ([4ac759c](https://github.com/darkanakin41/atelier-ai/commit/4ac759c2ddac39f01940719b5982f9c9cb2676af))

## [1.46.0](https://github.com/darkanakin41/atelier-ai/compare/v1.45.0...v1.46.0) (2026-06-07)

### Features

* **desktop:** deterministic agent status via Claude Code hooks ([122c222](https://github.com/darkanakin41/atelier-ai/commit/122c222970d58a0dc5eed8bb8da85a7cf101dc7a))

## [1.45.0](https://github.com/darkanakin41/atelier-ai/compare/v1.44.1...v1.45.0) (2026-06-07)

### Features

* **desktop:** nested / recursive pane tiling (split depth > 1) ([e62381f](https://github.com/darkanakin41/atelier-ai/commit/e62381f5bf5812c440a7f0cdcf748c65706a6d4b))

## [1.44.1](https://github.com/darkanakin41/atelier-ai/compare/v1.44.0...v1.44.1) (2026-06-07)

### Bug Fixes

* **desktop:** stop terminals starting blank on launch (PTY startup race) ([3392ef0](https://github.com/darkanakin41/atelier-ai/commit/3392ef06b355375743861992e3dd4678c9b5e7fd))

## [1.44.0](https://github.com/darkanakin41/atelier-ai/compare/v1.43.0...v1.44.0) (2026-06-06)

### Features

* **desktop:** apply the selected theme to the whole app, not just the terminal ([ce3b049](https://github.com/darkanakin41/atelier-ai/commit/ce3b049f81e546e6e57ebe185b7b12cfada56440))

## [1.43.0](https://github.com/darkanakin41/atelier-ai/compare/v1.42.0...v1.43.0) (2026-06-06)

### Features

* keyboard copy mode in the terminal ([1c12b9d](https://github.com/darkanakin41/atelier-ai/commit/1c12b9d364a981f97a9bef66e74af9ea2f0e56de))

## [1.42.0](https://github.com/darkanakin41/atelier-ai/compare/v1.41.0...v1.42.0) (2026-06-06)

### Features

* **desktop:** resizable pane dividers via mouse drag ([7ec40d2](https://github.com/darkanakin41/atelier-ai/commit/7ec40d2837aebff92e52f49d2b7bf899a90d470b))
* selectable terminal themes ([35b1a5d](https://github.com/darkanakin41/atelier-ai/commit/35b1a5d0aa0a1dcdf3578fafbff909c7fd482f69))

## [1.41.0](https://github.com/darkanakin41/atelier-ai/compare/v1.40.5...v1.41.0) (2026-06-06)

### Features

* bound live WebGL contexts with a visibility-driven renderer pool ([159dc47](https://github.com/darkanakin41/atelier-ai/commit/159dc47501ae90ace00c307b47c6cdf709d06f07))

### Performance Improvements

* **desktop:** build PTY off the PtyMap lock in pty_start ([a2d941e](https://github.com/darkanakin41/atelier-ai/commit/a2d941e8fed21f5ae91e2c19feeea68ef88a26fd))

## [1.40.5](https://github.com/darkanakin41/atelier-ai/compare/v1.40.4...v1.40.5) (2026-06-06)

### Bug Fixes

* **desktop:** drop PTY sessions off the PtyMap lock ([0a086cb](https://github.com/darkanakin41/atelier-ai/commit/0a086cbfa1f0832e671e9ffdbe80b6cbc55b5de0))

## [1.40.4](https://github.com/darkanakin41/atelier-ai/compare/v1.40.3...v1.40.4) (2026-06-06)

### Bug Fixes

* stream PTY output as raw bytes over a per-session channel ([96e678e](https://github.com/darkanakin41/atelier-ai/commit/96e678e86a8913ff84d2eb27ec54f08a691e6840))

## [1.40.3](https://github.com/darkanakin41/atelier-ai/compare/v1.40.2...v1.40.3) (2026-06-06)

### Documentation

* note the Windows console-flash quirk is upstream Claude Code ([7adab85](https://github.com/darkanakin41/atelier-ai/commit/7adab85a878ab9491a692db60e4148edfb2e9b38))

## [1.40.2](https://github.com/darkanakin41/atelier-ai/compare/v1.40.1...v1.40.2) (2026-06-06)

### Bug Fixes

* classify Claude status from the rendered screen, not raw chunks ([88d42b3](https://github.com/darkanakin41/atelier-ai/commit/88d42b37b7885c7155521f0607a3edc4bb1631bb))

### Documentation

* reconcile project-plan status with completed 2.0.0 phase ([13f005c](https://github.com/darkanakin41/atelier-ai/commit/13f005c3fbde74167ad9fdaff803f0f5ba2f1c9e))

## [1.40.1](https://github.com/darkanakin41/atelier-ai/compare/v1.40.0...v1.40.1) (2026-06-06)

### Performance Improvements

* **desktop:** skip ignored paths in the filesystem watcher ([8054f99](https://github.com/darkanakin41/atelier-ai/commit/8054f992d8f4e8fa5a970a65da619b58b0f6147a))

## [1.40.0](https://github.com/darkanakin41/atelier-ai/compare/v1.39.1...v1.40.0) (2026-06-06)

### Features

* persist the focused pane via debounced write ([0c8e24a](https://github.com/darkanakin41/atelier-ai/commit/0c8e24a886ea1478b94f09f57eee9a2df1f983c3))

## [1.39.1](https://github.com/darkanakin41/atelier-ai/compare/v1.39.0...v1.39.1) (2026-06-06)

### Code Refactors

* extract shared workspace/session types to break lib→store cycle ([9567662](https://github.com/darkanakin41/atelier-ai/commit/95676625645a8063a2fc408830311035032fa808))

## [1.39.0](https://github.com/darkanakin41/atelier-ai/compare/v1.38.0...v1.39.0) (2026-06-06)

### Features

* session restore on launch (layout only) ([9a325f3](https://github.com/darkanakin41/atelier-ai/commit/9a325f35e5f92df42abc30172ce52feb2406b4ea))

## [1.38.0](https://github.com/darkanakin41/atelier-ai/compare/v1.37.0...v1.38.0) (2026-06-06)

### Features

* background notifications + in-workspace pane highlight ([6ec3e9e](https://github.com/darkanakin41/atelier-ai/commit/6ec3e9e90ff06f2cf5f3cc2deb195cfcf8222777))

## [1.37.0](https://github.com/darkanakin41/atelier-ai/compare/v1.36.10...v1.37.0) (2026-06-06)

### Features

* semantic agent status detection (blocked/working/done/idle) ([c003b59](https://github.com/darkanakin41/atelier-ai/commit/c003b5982de4775842a1e2a73e88c6e1feea213d))

## [1.36.10](https://github.com/darkanakin41/atelier-ai/compare/v1.36.9...v1.36.10) (2026-06-06)

### Documentation

* cross-link herdr-inspired issues to phase docs ([5a9ebb8](https://github.com/darkanakin41/atelier-ai/commit/5a9ebb886bd6f30220c183618c7915e56099f566))

## [1.36.9](https://github.com/darkanakin41/atelier-ai/compare/v1.36.8...v1.36.9) (2026-06-04)

### Bug Fixes

* resolve Critical+Important codebase-audit findings ([908a550](https://github.com/darkanakin41/atelier-ai/commit/908a55031aa25fa778ccaf5ab784659a5a6dcc1e))

## [1.36.8](https://github.com/darkanakin41/atelier-ai/compare/v1.36.7...v1.36.8) (2026-06-04)

### Bug Fixes

* local dev setup for desktop + backend ([e629f51](https://github.com/darkanakin41/atelier-ai/commit/e629f51d4945c66ad1a0b5d2a1e2cf8b46f7f722))

## [1.36.7](https://github.com/darkanakin41/atelier-ai/compare/v1.36.6...v1.36.7) (2026-06-03)

### Bug Fixes

* **desktop:** send a valid UUID as the backend session id ([0c9e3e2](https://github.com/darkanakin41/atelier-ai/commit/0c9e3e262fe69f3951d219a8a78eab1248ef9de2))

### CI/CD

* temporarily disable e2e job ([f7e8d49](https://github.com/darkanakin41/atelier-ai/commit/f7e8d498329cec5b3591a91cabdbad9fc0e0d5b4))

## [1.36.6](https://github.com/darkanakin41/atelier-ai/compare/v1.36.5...v1.36.6) (2026-06-03)

### Bug Fixes

* **backend:** make desktop app reach a remote backend ([e128d02](https://github.com/darkanakin41/atelier-ai/commit/e128d020bdcfe077cc573a6813754285a5d3f431))

## [1.36.5](https://github.com/darkanakin41/atelier-ai/compare/v1.36.4...v1.36.5) (2026-06-03)

### CI/CD

* skip lint/test jobs on release tags ([77188fb](https://github.com/darkanakin41/atelier-ai/commit/77188fbde203161ea01d757d11aadfbe8cf9b33b))

## [1.36.4](https://github.com/darkanakin41/atelier-ai/compare/v1.36.3...v1.36.4) (2026-06-03)

### Bug Fixes

* **backend:** bundle deps into the image (no runtime node_modules) ([a274502](https://github.com/darkanakin41/atelier-ai/commit/a274502eccb3bcb35696a005882d79e06681025d))

## [1.36.3](https://github.com/darkanakin41/atelier-ai/compare/v1.36.2...v1.36.3) (2026-06-03)

### Bug Fixes

* **ci:** install xdg-utils for AppImage bundling ([d10a511](https://github.com/darkanakin41/atelier-ai/commit/d10a511743b572cf798789e1566e27360fcceca3))

## [1.36.2](https://github.com/darkanakin41/atelier-ai/compare/v1.36.1...v1.36.2) (2026-06-03)

### CI/CD

* **backend:** deploy to ArgoCD on release tag ([34b3494](https://github.com/darkanakin41/atelier-ai/commit/34b349422a2589d905ccf1e67204e1a0a5acc709))

## [1.36.1](https://github.com/darkanakin41/atelier-ai/compare/v1.36.0...v1.36.1) (2026-06-03)

### Bug Fixes

* **backend:** make the production image actually runnable ([4e7d932](https://github.com/darkanakin41/atelier-ai/commit/4e7d932fd281b5456385b5f309e8f498f9fb56f3))

## [1.36.0](https://github.com/darkanakin41/atelier-ai/compare/v1.35.1...v1.36.0) (2026-06-03)

### Features

* **backend:** pre-deploy drizzle migration runner ([f3f3966](https://github.com/darkanakin41/atelier-ai/commit/f3f39669b839b29c7fdf63393a4dd6974c8b00a0))

## [1.35.1](https://github.com/darkanakin41/atelier-ai/compare/v1.35.0...v1.35.1) (2026-06-03)

### CI/CD

* **backend:** build + push backend image to Harbor on backend/packages changes ([c7dc96d](https://github.com/darkanakin41/atelier-ai/commit/c7dc96d9fefa046db37f804e12c7834ef450f88c))

## [1.35.0](https://github.com/darkanakin41/atelier-ai/compare/v1.34.0...v1.35.0) (2026-06-02)

### Features

* **desktop:** cache skills per workspace with manual refresh ([da91313](https://github.com/darkanakin41/atelier-ai/commit/da91313e2844067ce512bd3a992dc82f77606e01))
* **desktop:** per-account Claude usage tab in Settings ([b79f900](https://github.com/darkanakin41/atelier-ai/commit/b79f90024a3cb46757969e8974eaf354d0879227))

## [1.34.0](https://github.com/darkanakin41/atelier-ai/compare/v1.33.0...v1.34.0) (2026-06-02)

### Features

* **desktop:** Settings as a dedicated screen instead of a modal ([727a0e6](https://github.com/darkanakin41/atelier-ai/commit/727a0e6d59f951c5ea70e3beee6a05f35eb7b690))

### Bug Fixes

* **desktop:** robust remote Claude account detection via serde ([c77a3f2](https://github.com/darkanakin41/atelier-ai/commit/c77a3f28f270f0f7a5f4a6f92b816b188224f41c))

## [1.33.0](https://github.com/darkanakin41/atelier-ai/compare/v1.32.0...v1.33.0) (2026-06-02)

### Features

* **desktop:** detect which Claude account is on which machine ([b825245](https://github.com/darkanakin41/atelier-ai/commit/b8252456cc9fd104fdbaaa3948768aad334d0474))

### Bug Fixes

* **desktop:** prevent whole-window black screen on maximize ([67f9f79](https://github.com/darkanakin41/atelier-ai/commit/67f9f7944adbf9be9dc8db5055038034d53cf1b3))

## [1.32.0](https://github.com/darkanakin41/atelier-ai/compare/v1.31.0...v1.32.0) (2026-06-02)

### Features

* **desktop:** Shift+Enter newline and clipboard image paste in terminal ([8952a1c](https://github.com/darkanakin41/atelier-ai/commit/8952a1cbdbee0b86e055faa90d9d2782e636fecb))

## [1.31.0](https://github.com/darkanakin41/atelier-ai/compare/v1.30.0...v1.31.0) (2026-06-02)

### Features

* **desktop:** backend status footer, session-close fix, panel toggle ([e4531ce](https://github.com/darkanakin41/atelier-ai/commit/e4531ce260d31d519d03172fbe293d2dc8ea2d42))

## [1.30.0](https://github.com/darkanakin41/atelier-ai/compare/v1.29.0...v1.30.0) (2026-06-01)

### Features

* **desktop:** session header reset, fullscreen, and reduce controls ([8f9c909](https://github.com/darkanakin41/atelier-ai/commit/8f9c909360bb12b88acf72e6d81b430619818e31))

## [1.29.0](https://github.com/darkanakin41/atelier-ai/compare/v1.28.1...v1.29.0) (2026-06-01)

### Features

* server-side skills in the right drawer ([994e230](https://github.com/darkanakin41/atelier-ai/commit/994e230b29c831e457c3ef2899facacb4d9c8e11))

## [1.28.1](https://github.com/darkanakin41/atelier-ai/compare/v1.28.0...v1.28.1) (2026-06-01)

### Bug Fixes

* **desktop:** stop console flash on Windows git refresh ([67b2dff](https://github.com/darkanakin41/atelier-ai/commit/67b2dffd4188655b43c9aeec4070bc46a5af6a9e))

## [1.28.0](https://github.com/darkanakin41/atelier-ai/compare/v1.27.4...v1.28.0) (2026-05-30)

### Features

* **desktop:** remove git/env drawer tabs; add waiting-input detection ([dfd2bbb](https://github.com/darkanakin41/atelier-ai/commit/dfd2bbb858f404c93a78ea06aaba252c18664584))

## [1.27.4](https://github.com/darkanakin41/atelier-ai/compare/v1.27.3...v1.27.4) (2026-05-22)

### Bug Fixes

* **desktop:** resolve terminal input and premature-exit bugs in dev mode ([3add94d](https://github.com/darkanakin41/atelier-ai/commit/3add94dc2219154b4ec3eab99195e42281f73038))

## [1.27.3](https://github.com/darkanakin41/atelier-ai/compare/v1.27.2...v1.27.3) (2026-05-22)

### Bug Fixes

* **desktop:** restore terminal focus reliably after window/UI events ([6a54f1b](https://github.com/darkanakin41/atelier-ai/commit/6a54f1bb72babe3000bc151a31bd90d97a48a268))

## [1.27.2](https://github.com/darkanakin41/atelier-ai/compare/v1.27.1...v1.27.2) (2026-05-15)

### Tests

* increase desktop coverage from 37% to 42% ([6dcc2fc](https://github.com/darkanakin41/atelier-ai/commit/6dcc2fce8e28ae4775e7b9e59845b388f5a75213))

## [1.27.1](https://github.com/darkanakin41/atelier-ai/compare/v1.27.0...v1.27.1) (2026-05-15)

### Documentation

* **2.0.0-M5:** hardening + dev loop docs ([434abef](https://github.com/darkanakin41/atelier-ai/commit/434abefb23f3de99cafc98f3d1a172454e925ce9))

## [1.27.0](https://github.com/darkanakin41/atelier-ai/compare/v1.26.0...v1.27.0) (2026-05-15)

### Features

* **2.0.0-M3:** PTY transcript streaming ([6a85813](https://github.com/darkanakin41/atelier-ai/commit/6a85813129270da0378cbacabf68da9f12795b68))

## [1.26.0](https://github.com/darkanakin41/atelier-ai/compare/v1.25.1...v1.26.0) (2026-05-15)

### Features

* **2.0.0-M2:** workspace API + client migration ([36bc72d](https://github.com/darkanakin41/atelier-ai/commit/36bc72d3915e605e45e2812a5a4679d191c8c708))

## [1.25.1](https://github.com/darkanakin41/atelier-ai/compare/v1.25.0...v1.25.1) (2026-05-14)

### Tests

* vitest unit suite + dedicated CI test stage ([9369951](https://github.com/darkanakin41/atelier-ai/commit/9369951dd86ca302628d0b0adf1d26dc27db1d4e))

## [1.25.0](https://github.com/darkanakin41/atelier-ai/compare/v1.24.5...v1.25.0) (2026-05-14)

### Features

* 2.0.0-M1 — monorepo restructure + backend/shared scaffold ([a867d72](https://github.com/darkanakin41/atelier-ai/commit/a867d727421a6ce93cbca5a8d067cf9c8abe7efe))
* add ErrorBoundary atom ([a4b100b](https://github.com/darkanakin41/atelier-ai/commit/a4b100be8ab8ac75824528e2f01884b1f7036081))
* custom agent per workspace, derived store selectors, compact sidebar ([ea5f3f7](https://github.com/darkanakin41/atelier-ai/commit/ea5f3f73e19517a8adf125fff165de0f25f22ad6))
* keyboard-first navigation ([93ba005](https://github.com/darkanakin41/atelier-ai/commit/93ba00535b9b13e0dd50d91e300abe3d5643ba9c))
* persistent PTY log + workspace session count ([19f3b6c](https://github.com/darkanakin41/atelier-ai/commit/19f3b6c6249c78c3cbe8a4cf03f654c05f1239dd))
* Playwright E2E smoke test + GitHub Actions CI ([3306b1e](https://github.com/darkanakin41/atelier-ai/commit/3306b1ef53b76233724d0690b8c1b6c0c699fb9c))
* session transcript export + watch-mode git status ([02997c6](https://github.com/darkanakin41/atelier-ai/commit/02997c64093b51fb2cac6040a3fac732bc0f09da))
* SessionManager transport layer + WebSocket protocol sketch ([fdf9a53](https://github.com/darkanakin41/atelier-ai/commit/fdf9a539a73888a6dc15c49b8b2b9bf1fb44584c))
* shortcuts overlay, recent files, auto-expand to git-modified files ([15cb4ae](https://github.com/darkanakin41/atelier-ai/commit/15cb4aea1c5ed9dbbe18aa78813d2804ba1e5b0f))
* workspace avatar + React.memo on SessionPane ([11dc869](https://github.com/darkanakin41/atelier-ai/commit/11dc869e1bd41938a8c5d3357ee28f9501b2338d))
* workspace filter, sort by recency, and metadata subtitle ([1e8cf68](https://github.com/darkanakin41/atelier-ai/commit/1e8cf685a26190542f1486aaaabba4f589760487))
* workspace import/export, structured errors, virtualize FileExplorer ([59877e2](https://github.com/darkanakin41/atelier-ai/commit/59877e28f30cee67b0d3295e50276cd2e34808e2))

### Bug Fixes

* always show agent sub-menu in workspace context menu ([265f383](https://github.com/darkanakin41/atelier-ai/commit/265f383ca72a776e415f041904bc727a457946c7))
* arrow key nav on workspace list bypasses ContextMenuTrigger ([27b711a](https://github.com/darkanakin41/atelier-ai/commit/27b711a054f9ae84b25cc3e338b143148d0dfc9b))
* integrate recent files into FileExplorer list instead of separate strip ([d1ee8ae](https://github.com/darkanakin41/atelier-ai/commit/d1ee8aec50b9d0e5f56e55f4e7e34c1fdbf4d4a6))
* keyboard shortcuts intercepted inside terminal ([3765f67](https://github.com/darkanakin41/atelier-ai/commit/3765f67a77596cdade726acef24d0fed173d6ee9))
* more visible header icons, larger sidebar workspace font ([3fe65eb](https://github.com/darkanakin41/atelier-ai/commit/3fe65eb44ef89085e72d99544f27eded552e124c))
* move ?? [] outside Zustand selector to prevent infinite re-render ([ce06f2d](https://github.com/darkanakin41/atelier-ai/commit/ce06f2da2c6c665cee3ba9cf1ff85db91f80f276))
* remove !e.shiftKey guard from ? shortcut — Shift is required to type ? ([fba3598](https://github.com/darkanakin41/atelier-ai/commit/fba35989473e48ff0c72e930ee3b23d565972a45))

### Miscellaneous Chores

* remove completed items from ideas.md ([229e8f0](https://github.com/darkanakin41/atelier-ai/commit/229e8f0ea25802c1364a35240f0390d3e956097b))

### Code Refactors

* extract usePtySession hook from Terminal ([c7ff4d0](https://github.com/darkanakin41/atelier-ai/commit/c7ff4d0629457fb094b962a25cd3007d179b6338))
* Storybook setup + full atomic design extraction ([070a45f](https://github.com/darkanakin41/atelier-ai/commit/070a45f03547ffa8cede573ace5825a74b2d9385))

### CI/CD

* add e2e job, restore existing pipeline ([a952567](https://github.com/darkanakin41/atelier-ai/commit/a9525676bb93bc252e9c544dff47daf1a6cd2dae))
* replace GitHub Actions with GitLab CI pipeline ([9f9759c](https://github.com/darkanakin41/atelier-ai/commit/9f9759c766a5df9b568c2b1cef1660c7ed812176))

## [1.24.5](https://github.com/darkanakin41/atelier-ai/compare/v1.24.4...v1.24.5) (2026-05-12)

### Documentation

* remove CLI quick-launch idea ([fd51d84](https://github.com/darkanakin41/atelier-ai/commit/fd51d8459c4f2ae3782b58457aec6544da7620af))
* remove completed items from ideas.md ([b08ef00](https://github.com/darkanakin41/atelier-ai/commit/b08ef005aa42130f39027792ed34733576c9e59e))
* update ideas.md with new enhancements and mark completed items ([d78d7c8](https://github.com/darkanakin41/atelier-ai/commit/d78d7c89e1679ec2ceeae66063635e6890bbdd68))

## [1.24.4](https://github.com/darkanakin41/atelier-ai/compare/v1.24.3...v1.24.4) (2026-05-12)

### Performance Improvements

* move local Tauri commands off the async runtime thread ([62bcee7](https://github.com/darkanakin41/atelier-ai/commit/62bcee77a267fb36e839eb74cdf3b251f12976e3))

## [1.24.3](https://github.com/darkanakin41/atelier-ai/compare/v1.24.2...v1.24.3) (2026-05-12)

### Performance Improvements

* eliminate freeze on file open and workspace switch ([eeccc73](https://github.com/darkanakin41/atelier-ai/commit/eeccc736120fd1ec09ff2cdea91164ed2b5c36bc))

## [1.24.2](https://github.com/darkanakin41/atelier-ai/compare/v1.24.1...v1.24.2) (2026-05-12)

### Bug Fixes

* resolve circular chunk causing blank production screen ([cbc2635](https://github.com/darkanakin41/atelier-ai/commit/cbc2635fec3dcbe9568a2f41011c54a3c790394e))

## [1.24.1](https://github.com/darkanakin41/atelier-ai/compare/v1.24.0...v1.24.1) (2026-05-12)

### Bug Fixes

* EnvEditor takes full panel width ([c719751](https://github.com/darkanakin41/atelier-ai/commit/c7197512ae4247b04cc9083b04166e155793670a))

## [1.24.0](https://github.com/darkanakin41/atelier-ai/compare/v1.23.0...v1.24.0) (2026-05-12)

### Features

* per-workspace env variable injection ([e42a884](https://github.com/darkanakin41/atelier-ai/commit/e42a884c4ace4f471291508c52bd8de496d3fe59))

## [1.23.0](https://github.com/darkanakin41/atelier-ai/compare/v1.22.0...v1.23.0) (2026-05-12)

### Features

* expand highlight.js language support ([7a7754d](https://github.com/darkanakin41/atelier-ai/commit/7a7754dd4b0ef254e70b158070b778fd37f98d8f))

## [1.22.0](https://github.com/darkanakin41/atelier-ai/compare/v1.21.0...v1.22.0) (2026-05-12)

### Features

* session rename, exit toasts, lazy highlight.js ([8c7fdaa](https://github.com/darkanakin41/atelier-ai/commit/8c7fdaa059c15cb6d28af7e6250097bf1c390cde))

## [1.21.0](https://github.com/darkanakin41/atelier-ai/compare/v1.20.0...v1.21.0) (2026-05-12)

### Features

* show recent (ghost) workspaces in command palette ([dcfb573](https://github.com/darkanakin41/atelier-ai/commit/dcfb5731139fed1cc7ab7b52d40c404281871495))

## [1.20.0](https://github.com/darkanakin41/atelier-ai/compare/v1.19.0...v1.20.0) (2026-05-12)

### Features

* command palette (Ctrl+K) ([c40c385](https://github.com/darkanakin41/atelier-ai/commit/c40c385c8500c289ba9b10025ce6095d2cfe7c62))

## [1.19.0](https://github.com/darkanakin41/atelier-ai/compare/v1.18.0...v1.19.0) (2026-05-12)

### Features

* settings panel, session persistence, git status in file tree ([8f17cf9](https://github.com/darkanakin41/atelier-ai/commit/8f17cf90f104f7f2a41eac4c6931ff58191fee34))

## [1.18.0](https://github.com/darkanakin41/atelier-ai/compare/v1.17.0...v1.18.0) (2026-05-12)

### Features

* git diff tab in workspace panel ([dbd95d0](https://github.com/darkanakin41/atelier-ai/commit/dbd95d01834b231b8650fad3d075da7566508696))

## [1.17.0](https://github.com/darkanakin41/atelier-ai/compare/v1.16.0...v1.17.0) (2026-05-12)

### Features

* open terminal session in workspace directory ([8b7f7f5](https://github.com/darkanakin41/atelier-ai/commit/8b7f7f57e573a6267893bfd29330322147b60626))

## [1.16.0](https://github.com/darkanakin41/atelier-ai/compare/v1.15.0...v1.16.0) (2026-05-12)

### Features

* lazy per-section tool loading ([9fde518](https://github.com/darkanakin41/atelier-ai/commit/9fde51817e6091a46f0b180470e56fa8dc118076))

## [1.15.0](https://github.com/darkanakin41/atelier-ai/compare/v1.14.0...v1.15.0) (2026-05-12)

### Features

* collapsible tool groups, first group open by default ([cf34bde](https://github.com/darkanakin41/atelier-ai/commit/cf34bdea70c762aedea9e770b9e3c2c1af73dc21))

## [1.14.0](https://github.com/darkanakin41/atelier-ai/compare/v1.13.0...v1.14.0) (2026-05-12)

### Features

* render .md/.mdx files as markdown preview ([2c90766](https://github.com/darkanakin41/atelier-ai/commit/2c9076675c46e6714b2772ea92ed64cb1d347a16))

## [1.13.0](https://github.com/darkanakin41/atelier-ai/compare/v1.12.0...v1.13.0) (2026-05-12)

### Features

* show dotfiles and dot-folders in file explorer ([fb08d57](https://github.com/darkanakin41/atelier-ai/commit/fb08d571f31979c33db71bf305893ca01653104f))

### Bug Fixes

* code viewer expands to fill panel width on resize ([334bf26](https://github.com/darkanakin41/atelier-ai/commit/334bf267ff66a4b756b4bce6555c4914bfee1d57))

## [1.12.0](https://github.com/darkanakin41/atelier-ai/compare/v1.11.0...v1.12.0) (2026-05-12)

### Features

* file explorer split view with syntax-highlighted code viewer ([27b0b50](https://github.com/darkanakin41/atelier-ai/commit/27b0b50eb30a7ddc13e4534546f512e3ed0e386a))

## [1.11.0](https://github.com/darkanakin41/atelier-ai/compare/v1.10.0...v1.11.0) (2026-05-12)

### Features

* allow workspace panel to resize up to 50% of window width ([dcc8d12](https://github.com/darkanakin41/atelier-ai/commit/dcc8d12bda7e24c6a02fdf46eac9a8517e581710))
* slim custom scrollbars app-wide ([1fcf297](https://github.com/darkanakin41/atelier-ai/commit/1fcf29774fc4133cee73fb8ecc0a9d615708c0f2))
* tabbed workspace panel (tools / files) ([6f5a314](https://github.com/darkanakin41/atelier-ai/commit/6f5a3147dc58824d7b95ea6ae544c84e6394dd4e))

## [1.10.0](https://github.com/darkanakin41/atelier-ai/compare/v1.9.2...v1.10.0) (2026-05-12)

### Features

* add file explorer to workspace panel ([5ce57c8](https://github.com/darkanakin41/atelier-ai/commit/5ce57c822dd869b263dc692949644cbbef51894c))

## [1.9.2](https://github.com/darkanakin41/atelier-ai/compare/v1.9.1...v1.9.2) (2026-05-12)

### Code Refactors

* move Rust modules into src/commands/ subfolder ([342f81d](https://github.com/darkanakin41/atelier-ai/commit/342f81df1a46193957057c0a7980e4e1547d7930))

## [1.9.1](https://github.com/darkanakin41/atelier-ai/compare/v1.9.0...v1.9.1) (2026-05-12)

### Code Refactors

* split lib.rs into focused modules ([35cd1bc](https://github.com/darkanakin41/atelier-ai/commit/35cd1bcc4d6686fb534d8177b34777316cb85864))

## [1.9.0](https://github.com/darkanakin41/atelier-ai/compare/v1.8.1...v1.9.0) (2026-05-12)

### Features

* add Open in JetBrains button to workspace panel ([555e462](https://github.com/darkanakin41/atelier-ai/commit/555e4625462bf730f09f7322fe200af1724edadc))

## [1.8.1](https://github.com/darkanakin41/atelier-ai/compare/v1.8.0...v1.8.1) (2026-05-12)

### Bug Fixes

* suppress console windows when spawning SSH on Windows ([d4d8938](https://github.com/darkanakin41/atelier-ai/commit/d4d8938f94ba49e8064254eeac8934dba0131c0f))

### Miscellaneous Chores

* add no-bundle Windows build script ([066b4be](https://github.com/darkanakin41/atelier-ai/commit/066b4be68a063d647360d5af32ae5e3e7cf9aa3d))

## [1.8.0](https://github.com/darkanakin41/atelier-ai/compare/v1.7.0...v1.8.0) (2026-05-12)

### Features

* resizable panels, async SSH tools fetch, loading spinner, panel right ([8b21a60](https://github.com/darkanakin41/atelier-ai/commit/8b21a6027a66fbdd2e507d10f67ccb5f84471ffc))

## [1.7.0](https://github.com/darkanakin41/atelier-ai/compare/v1.6.0...v1.7.0) (2026-05-11)

### Features

* keep script drawer PTYs alive across workspace switches ([3b0e310](https://github.com/darkanakin41/atelier-ai/commit/3b0e31005d6416d53ea0e1f21e5d32755026588b))

## [1.6.0](https://github.com/darkanakin41/atelier-ai/compare/v1.5.0...v1.6.0) (2026-05-11)

### Features

* show running/done/failed status in script drawer ([6c39fc9](https://github.com/darkanakin41/atelier-ai/commit/6c39fc953a675e6e707f90b838418e8a031b84df))

### Bug Fixes

* reset script drawer when switching workspaces ([9a14e41](https://github.com/darkanakin41/atelier-ai/commit/9a14e41f11d5ffe6549c6db708ac6463027a7ac2))

## [1.5.0](https://github.com/darkanakin41/atelier-ai/compare/v1.4.1...v1.5.0) (2026-05-11)

### Features

* workspace tools panel with script drawer ([5d57cfc](https://github.com/darkanakin41/atelier-ai/commit/5d57cfc9d161fbdfb6877051b3c402d851c607c2))

## [1.4.1](https://github.com/darkanakin41/atelier-ai/compare/v1.4.0...v1.4.1) (2026-05-11)

### Documentation

* add conventions and a11y rules to CLAUDE.md; fix terminal search input a11y ([0e193b5](https://github.com/darkanakin41/atelier-ai/commit/0e193b55f643dbb75887ec5383b233047cba56cd))

## [1.4.0](https://github.com/darkanakin41/atelier-ai/compare/v1.3.0...v1.4.0) (2026-05-11)

### Features

* move sidebar workspace actions to right-click context menu ([092c02a](https://github.com/darkanakin41/atelier-ai/commit/092c02a172b473fb866182d4eb2e92659f852481))

## [1.3.0](https://github.com/darkanakin41/atelier-ai/compare/v1.2.1...v1.3.0) (2026-05-11)

### Features

* add search and unicode-graphemes addons to terminal ([553fadb](https://github.com/darkanakin41/atelier-ai/commit/553fadbb63e98f3994d63a88213175b41459d4de))

## [1.2.1](https://github.com/darkanakin41/atelier-ai/compare/v1.2.0...v1.2.1) (2026-05-11)

### Bug Fixes

* prevent sidebar row height shift on hover ([d02d047](https://github.com/darkanakin41/atelier-ai/commit/d02d04775068c91ff264780aadb32c24fdf19a26))

## [1.2.0](https://github.com/darkanakin41/atelier-ai/compare/v1.1.0...v1.2.0) (2026-05-11)

### Features

* clickable URLs in terminal via web-links addon ([4351e7f](https://github.com/darkanakin41/atelier-ai/commit/4351e7f5e6d968239af696f2ec4051646176668b))

## [1.1.0](https://github.com/darkanakin41/atelier-ai/compare/v1.0.1...v1.1.0) (2026-05-11)

### Features

* dev vs production title, color theme, and sidebar badge ([434f22e](https://github.com/darkanakin41/atelier-ai/commit/434f22e66cbbf327a949b3b27189095fb36c0883))

## [1.0.1](https://github.com/darkanakin41/atelier-ai/compare/v1.0.0...v1.0.1) (2026-05-11)

### Bug Fixes

* keep workspace PTYs alive when switching between workspaces ([661db6e](https://github.com/darkanakin41/atelier-ai/commit/661db6e407f8b2c8aff99a53e33a91bad207e7c0))

## 1.0.0 (2026-05-11)

### Features

* 1.3.0 remote machines via SSH + fix login shell PATH ([4136d26](https://github.com/darkanakin41/atelier-ai/commit/4136d26ffebca0ed1c0997303e1ce2c805e8fcd5))
* 1.5.0 phosphor command UI — futuristic dark theme + atomic components ([0fc1bad](https://github.com/darkanakin41/atelier-ai/commit/0fc1bad3207afa8e0ad96292a2702a5a1b18fcd5))
* workspace system + multi-session layout (1.1.0 – 1.2.0) ([ea62c4d](https://github.com/darkanakin41/atelier-ai/commit/ea62c4d6e54a24c25768c1ea33a74b55e80cd30a))

### Documentation

* add project plan as the canonical source ([151adf7](https://github.com/darkanakin41/atelier-ai/commit/151adf7b2dd6bc2bcb5a321dbc8944c32f7850f0))

### Miscellaneous Chores

* add project-level Claude Code permission allowlist ([eefe605](https://github.com/darkanakin41/atelier-ai/commit/eefe605e2567479a53b58fabd94f3867d4a7bde6))
* rename file ([1dc6c49](https://github.com/darkanakin41/atelier-ai/commit/1dc6c493f2f2943a81efb6cf600abd117da73fa1))
