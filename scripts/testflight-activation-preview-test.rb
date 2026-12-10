# frozen_string_literal: true
require "minitest/autorun"
require_relative "testflight-activation-preview"

class ActivationPreviewTest < Minitest::Test
  ROOT = File.expand_path("..", __dir__)
  ACTIVE = File.read(File.join(ROOT, "codemagic.yaml"))
  TEMPLATE = File.read(File.join(ROOT, "docs/codemagic-testflight.example.yaml"))
  KEY = TestFlightActivation::KEY
  def generate(active = ACTIVE, template = TEMPLATE)
    TestFlightActivation.generate(active, template)
  end
  def test_preserves_every_active_byte_and_workflow
    candidate = generate
    assert candidate.start_with?(ACTIVE)
    original = TestFlightActivation.parse(ACTIVE)
    parsed = TestFlightActivation.parse(candidate)
    assert_equal original, parsed.merge("workflows" => parsed["workflows"].reject { |k, _| k == KEY })
    assert_equal TestFlightActivation.parse(TEMPLATE)["workflows"][KEY], parsed["workflows"][KEY]
  end
  def test_rejects_second_activation
    assert_raises(ArgumentError) { generate(generate) }
  end
  def test_rejects_public_distribution
    assert_raises(ArgumentError) { generate(ACTIVE, TEMPLATE.sub("submit_to_app_store: false", "submit_to_app_store: true")) }
  end
  def test_rejects_external_review
    assert_raises(ArgumentError) { generate(ACTIVE, TEMPLATE.sub("submit_to_testflight: false", "submit_to_testflight: true")) }
  end
  def test_rejects_automatic_trigger
    assert_raises(ArgumentError) { generate(ACTIVE, TEMPLATE.sub("    # triggering:", "    triggering: {}")) }
  end
  def test_rejects_duplicate_yaml_keys
    assert_raises(ArgumentError) { generate(ACTIVE, TEMPLATE.sub("submit_to_app_store: false", "submit_to_app_store: true\n        submit_to_app_store: false")) }
  end
  def test_rejects_unsafe_artifacts
    assert_raises(ArgumentError) { generate(ACTIVE, TEMPLATE.sub("build/testflight/*.ipa", "build/testflight-quarantine/*.ipa")) }
  end
  def test_rejects_changed_identity
    assert_raises(ArgumentError) { generate(ACTIVE, TEMPLATE.sub("bundle_identifier: com.robert.repwright", "bundle_identifier: wrong")) }
  end
  def test_rejects_lost_owner_gate
    assert_raises(ArgumentError) { generate(ACTIVE, TEMPLATE.sub("testflight-build-number.cjs --gate", "testflight-build-number.cjs config")) }
  end
  def test_rejects_non_workflow_append_location
    assert_raises(ArgumentError) { generate(ACTIVE + "\nother: {}\n") }
  end
  def test_rejects_unsafe_yaml_tag
    assert_raises(Psych::DisallowedClass) { TestFlightActivation.parse("x: !ruby/object:Object {}") }
  end
  def test_rejects_multi_document_yaml
    assert_raises(ArgumentError) { TestFlightActivation.parse("a: 1\n---\na: 2\n") }
  end
  def test_preserves_no_trailing_newline
    assert generate(ACTIVE.rstrip).start_with?(ACTIVE.rstrip + "\n")
  end
end
