# Greptile

Greptile reviews every pull request and every push to one. This page adds to steps 6, 7 and 9 of `pull-requests.md`: how long to wait for its review, where its findings are, how to answer so that it learns, and when to stop.

## Wait for its review of the tip

- The review gets ten minutes from the push. It has ended when the check run "Greptile Review" on the tip is `completed`.
- Its findings are the line comments by `greptile-apps[bot]`. Read them when the review has ended, and once more a few seconds later: parts of a review have arrived after its check ended.
- The check's `success`, the "Security Review" summary and an approving review say nothing about findings. Its own check runs, "Greptile Review" and "Greptile Security", are not among the checks that must pass.
- Every finding is addressed before merging: each one fixed test-first, or replied to in its thread with the reason the change stands; every thread resolved and the review of the tip ended or this page says to stop; never merge with an open Greptile thread.

## Answer so that it learns

Settle each finding as step 7 of `pull-requests.md` says, and add:

- to one that was right, a 👍;
- to one that was wrong or outside the change, a 👎, with `@greptileai` in the reply.

Only those two reactions and the replies teach it.

## When to stop

- **Stopping early never skips settling what it left.** Every finding it left is still addressed before merging: each one fixed test-first, or replied to in its thread with the reason the change stands; every thread resolved; never merge with an open Greptile thread.
- **Three reviews.** After the third review of one pull request, settle what it left and merge without waiting for a fourth.
- **It fails open.** With no review in ten minutes, or one that was skipped or failed, merge, and say so on the pull request and to the user. A `gh` call that fails says nothing about the review: ask again.
- **After a merge that did not wait** for the tip's review, read its comments once more when its check on the tip is `completed`: a review runs to its end after the merge. Stop looking ten minutes after the merge, and name a tip that was never reviewed among what is not proven yet. A finding that is right is new work, on a branch of its own.

## Commands

```sh
# How the checks on the tip ended, Greptile's among them
gh api 'repos/{owner}/{repo}/commits/<tip>/check-runs' --jq '.check_runs[] | [.name, .status, .conclusion] | @tsv'

# 👍 (+1) or 👎 (-1) on a finding
gh api 'repos/{owner}/{repo}/pulls/comments/<comment id>/reactions' -f content=+1
```
