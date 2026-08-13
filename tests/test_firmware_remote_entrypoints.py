"""Every variant has an adoption entry point, and it is the one devices import.

A `type: local` external-components path is resolved against the directory of
the *top-level* config, not the file that declares it. In this repo that top
level is firmware/variants/, so `../components` finds firmware/components. On
the machine of someone who adopted a device it is /config/esphome, so the same
string demands /config/components and the build fails with

    Could not find directory '/config/esphome/../components'

before it compiles a line. firmware/remote/*.yaml exists to close that gap: it
includes the variant unchanged and overrides `epp_components_source` with a git
source, so nothing has to be copied onto the Home Assistant box.

That only helps if devices actually import it, and only stays correct while the
component ref matches the ref of the package it is imported alongside — a
device compiled from `remote/x.yaml@main` with components pinned to an old tag
runs YAML and C++ from different commits. Neither condition fails loudly, so
they are asserted here.
"""

from __future__ import annotations

import re
from pathlib import Path

import pytest

from tests.esphome_yaml import CORE_YAML
from tests.esphome_yaml import REPO_ROOT
from tests.esphome_yaml import load_yaml

VARIANTS_DIR = REPO_ROOT / "firmware" / "variants"
REMOTE_DIR = REPO_ROOT / "firmware" / "remote"
VARIANT_FILES = sorted(VARIANTS_DIR.glob("*.yaml"))


def _import_ref(url: str) -> str:
    """The `@ref` a package_import_url pins itself to."""
    match = re.search(r"@([^@]+)$", url)
    assert match, f"package_import_url declares no @ref: {url}"
    return match.group(1)


def test_core_defaults_to_the_local_source() -> None:
    """In-repo builds must keep using the working tree.

    If the default ever flips to git, `esphome compile firmware/variants/x.yaml`
    would silently build the last pushed commit of the component instead of the
    edits under test — a change to epp_component.cpp would appear to do nothing.
    """
    source = load_yaml(CORE_YAML)["substitutions"]["epp_components_source"]
    assert source == {"type": "local", "path": "../components"}


@pytest.mark.parametrize("variant", VARIANT_FILES, ids=lambda p: p.stem)
def test_every_variant_has_a_remote_entrypoint(variant: Path) -> None:
    """A variant without a twin has nothing valid to hand an adopting device."""
    assert (REMOTE_DIR / variant.name).is_file(), (
        f"firmware/remote/{variant.name} is missing. Every variant needs one: it is what package_import_url points at."
    )


@pytest.mark.parametrize("variant", VARIANT_FILES, ids=lambda p: p.stem)
def test_import_url_points_at_the_remote_entrypoint(variant: Path) -> None:
    """The URL is baked into the flashed binary, so a wrong one is only
    discovered by a user whose adoption fails to compile."""
    url = load_yaml(variant)["dashboard_import"]["package_import_url"]
    assert f"/firmware/remote/{variant.stem}.yaml@" in url, url


@pytest.mark.parametrize("variant", VARIANT_FILES, ids=lambda p: p.stem)
def test_remote_entrypoint_includes_its_variant(variant: Path) -> None:
    """The twin must add a source override and nothing else.

    Any firmware content that lands here instead of in the variant ships to
    adopted devices but never to the binaries CI builds and flashes, so the two
    would drift apart with nothing to catch it.
    """
    doc = load_yaml(REMOTE_DIR / variant.name)
    assert set(doc) == {"substitutions", "packages"}, sorted(doc)
    assert set(doc["substitutions"]) == {"epp_components_source"}, sorted(doc["substitutions"])
    assert list(doc["packages"].values()) == [f"../variants/{variant.name}"]


@pytest.mark.parametrize("variant", VARIANT_FILES, ids=lambda p: p.stem)
def test_remote_entrypoint_uses_a_git_source(variant: Path) -> None:
    """A local path here would reintroduce the exact bug this file exists for."""
    source = load_yaml(REMOTE_DIR / variant.name)["substitutions"]["epp_components_source"]
    assert source["type"] == "git", source
    assert source["path"] == "firmware/components", source
    assert source["url"] == "https://github.com/${epp_repo_owner}/${epp_repo_name}", (
        f"{variant.name}: the twin must derive its URL from the repo substitutions "
        f"so a fork's devices fetch the fork's component."
    )


@pytest.mark.parametrize("variant", VARIANT_FILES, ids=lambda p: p.stem)
def test_component_ref_matches_the_imported_ref(variant: Path) -> None:
    """YAML and C++ must come from the same commit.

    package_import_url decides which commit's YAML an adopted device builds;
    this ref decides which commit's component it builds against. Pinning the
    import to a tag and leaving the component on main compiles a mismatched
    pair, and the failure surfaces as a runtime API mismatch, not a build error.
    """
    import_ref = _import_ref(load_yaml(variant)["dashboard_import"]["package_import_url"])
    source = load_yaml(REMOTE_DIR / variant.name)["substitutions"]["epp_components_source"]
    assert source["ref"] == import_ref, (
        f"{variant.name}: imported at @{import_ref} but its components come from {source['ref']!r}. Move both together."
    )


@pytest.mark.parametrize("remote", sorted(REMOTE_DIR.glob("*.yaml")), ids=lambda p: p.stem)
def test_remote_entrypoint_has_a_variant(remote: Path) -> None:
    """A twin for a deleted variant is a URL that resolves to a broken build."""
    assert (VARIANTS_DIR / remote.name).is_file(), f"firmware/remote/{remote.name} has no matching variant."
