# frozen_string_literal: true
# Generates a review-only candidate, never edits codemagic.yaml or uploads.
require "yaml"
require "json"
require "digest"

module TestFlightActivation
  KEY = "beyondrep-ios-internal-testflight"
  def self.check(condition, message)
    raise ArgumentError, message unless condition
  end
  def self.parse(text)
    # Reject duplicate mapping keys; safe_load alone accepts the last value.
    walk = lambda do |node|
      if node.is_a?(Psych::Nodes::Mapping)
        keys = node.children.each_slice(2).map do |key, _|
          check(key.is_a?(Psych::Nodes::Scalar), "Unsupported non-scalar YAML key")
          key.value
        end
        check(keys.uniq == keys, "Duplicate YAML mapping key")
      end
      (node.children || []).each { |child| walk.call(child) } if node.respond_to?(:children)
    end
    stream = Psych.parse_stream(text)
    check(stream.children.length == 1, "Expected exactly one YAML document")
    walk.call(stream)
    YAML.safe_load(text, aliases: false)
  end
  def self.generate(active, template)
    root = parse(active)
    stage = parse(template)
    check(root.is_a?(Hash) && root["workflows"].is_a?(Hash), "Missing active workflows")
    check(!root["workflows"].key?(KEY), "TestFlight workflow already installed")
    check(stage.is_a?(Hash) && stage.keys == ["workflows"] && stage["workflows"].keys == [KEY], "Unexpected template workflows")
    w = stage["workflows"][KEY]
    check(!w.key?("triggering") && !w.key?("when"), "Automatic triggering must remain disabled")
    check(w.dig("publishing", "app_store_connect", "submit_to_testflight") == false, "External review must remain disabled")
    check(w.dig("publishing", "app_store_connect", "submit_to_app_store") == false, "Public release must remain disabled")
    check(w.dig("environment", "ios_signing", "bundle_identifier") == "com.robert.repwright", "Bundle identity mismatch")
    scripts = w.fetch("scripts").map { |s| s.fetch("script") }
    check(scripts.first.include?("testflight-build-number.cjs --gate"), "Missing initial owner gate")
    check(scripts.last.include?("testflight-build-number.cjs --gate") && scripts.last.include?("testflight-release-gate.cjs promote"), "Missing final owner and artifact gate")
    check(w.fetch("artifacts").include?("build/testflight/*.ipa") && w.fetch("artifacts").none? { |s| s.include?("quarantine") }, "Unsafe publishing paths")
    # Keep the active file's bytes and comments intact; append only the
    # indented workflow entry. Reparse to verify the exact semantic result.
    lines = template.lines
    index = lines.index { |line| line.strip == "workflows:" }
    check(index, "Missing template workflow header")
    candidate = active + (active.end_with?("\n") ? "\n" : "\n\n") + lines.drop(index + 1).join
    expected = root.merge("workflows" => root["workflows"].merge(KEY => w))
    begin
      combined = parse(candidate)
    rescue Psych::SyntaxError
      raise ArgumentError, "Cannot safely append workflow; manual review required"
    end
    check(combined == expected, "Cannot safely append workflow; manual review required")
    candidate
  end
end

if $PROGRAM_NAME == __FILE__
  abort "Usage: ruby scripts/testflight-activation-preview.rb" unless ARGV.empty?
  root = File.expand_path("..", __dir__)
  active = File.read(File.join(root, "codemagic.yaml"))
  template = File.read(File.join(root, "docs/codemagic-testflight.example.yaml"))
  candidate = TestFlightActivation.generate(active, template)
  warn "REVIEW ONLY: active SHA-256 #{Digest::SHA256.hexdigest(active)}; candidate SHA-256 #{Digest::SHA256.hexdigest(candidate)}"
  warn "No files changed, no builds started. Review candidate in a separate activation PR."
  print candidate
end
