# Releasing koolGee

A release publishes koolGee everywhere at once: both packages to PyPI (`koolgee` and
`jupyterlab-course-kit`), and a GitHub Release with the Windows installer, the wheels and the
sdists. `.github/workflows/release.yml` does all of it when a version tag is pushed.

## One-time setup

PyPI accepts uploads from this repository's release workflow through
[trusted publishing](https://docs.pypi.org/trusted-publishers/), so no password or API token is
stored anywhere. Set it up once, for each of the two packages, while signed in to pypi.org:

1. Account → **Publishing** → **Add a new pending publisher** (GitHub tab).
2. Fill in:

   | Field | `koolgee` | `jupyterlab-course-kit` |
   |---|---|---|
   | PyPI Project Name | `koolgee` | `jupyterlab-course-kit` |
   | Owner | `mjbrv` | `mjbrv` |
   | Repository name | `koolgee` | `koolgee` |
   | Workflow name | `release.yml` | `release.yml` |
   | Environment name | `pypi` | `pypi-course-kit` |

   The environments differ because PyPI accepts only one pending publisher for the same
   repository, workflow and environment. The workflow publishes each package from its own job.

3. In the GitHub repository, **Settings → Environments → New environment**, twice: `pypi` and
   `pypi-course-kit`. Adding yourself under *Required reviewers* makes every release wait for
   your click before anything is uploaded.

To rehearse on [TestPyPI](https://test.pypi.org) first, do the same there
with environments `testpypi` (koolgee) and `testpypi-course-kit`, then run
**Actions → Release → Run workflow**. It builds and tests everything and uploads to
TestPyPI only; it makes no tag and no GitHub Release. Try it with
`pip install -i https://test.pypi.org/simple/ --extra-index-url https://pypi.org/simple/ koolgee`.

## Each release

1. Pick the version, e.g. `0.4.0`, and set it in all three places (a test fails if they differ):
   - `distribution/koolgee/__init__.py`: `__version__ = "0.4.0"`
   - `distribution/pyproject.toml`: `"jupyterlab_course_kit==0.4.0"`
   - `extension/package.json`: `"version": "0.4.0"`
2. Merge that to `main` through a pull request, as usual.
3. Tag the merged commit and push the tag:

   ```powershell
   git checkout main; git pull
   git tag v0.4.0
   git push origin v0.4.0
   ```

4. Watch **Actions → Release**. It checks that the tag matches the code, runs every check,
   builds and install-tests the packages and the installer on Windows, uploads to PyPI, then
   makes the GitHub Release.

A version number can be uploaded to PyPI only once. If a release fails after the upload, fix
the problem and release the next version (`0.4.1`) rather than reusing the tag.

## What users see

- The installer's download page is `https://github.com/mjbrv/koolgee/releases/latest`.
- Running koolGees notice the new version within the hour (it is announced once per version),
  and `koolgee update` updates whichever way koolGee was installed. See the Update section of
  [distribution/README.md](../distribution/README.md).
- The installer isn't code-signed, so Windows shows "Windows protected your PC" the first time.
  A code-signing certificate would remove that; sign `koolGee-Setup-*.exe` in the `installer`
  job of `.github/workflows/packages.yml` once there is one.
