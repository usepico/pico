import UIKit

// What stands for a host that has no web view alive, while the user swipes towards it or switches to it: its icon and its
// name on an empty page. It never shows a page, so a wrong host's page cannot show.
final class HostPlaceholder: UIView {
    // The host it stands for while it is one side of a swipe.
    var host: String?
    private var leaving = false
    private let icon = UIImageView()
    private let name = UILabel()

    override init(frame: CGRect) {
        super.init(frame: frame)
        backgroundColor = .systemBackground
        name.font = .systemFont(ofSize: 22, weight: .semibold)
        name.textColor = .label
        name.textAlignment = .center
        name.numberOfLines = 2
        name.lineBreakMode = .byTruncatingTail
        name.adjustsFontForContentSizeCategory = false
        let stack = UIStackView(arrangedSubviews: [icon, name])
        stack.axis = .vertical
        stack.alignment = .center
        stack.spacing = 16
        stack.translatesAutoresizingMaskIntoConstraints = false
        addSubview(stack)
        icon.translatesAutoresizingMaskIntoConstraints = false
        NSLayoutConstraint.activate([
            icon.widthAnchor.constraint(equalToConstant: 64),
            icon.heightAnchor.constraint(equalToConstant: 64),
            stack.centerXAnchor.constraint(equalTo: centerXAnchor),
            stack.centerYAnchor.constraint(equalTo: centerYAnchor, constant: -40),
            stack.leadingAnchor.constraint(greaterThanOrEqualTo: leadingAnchor, constant: 24),
            stack.trailingAnchor.constraint(lessThanOrEqualTo: trailingAnchor, constant: -24)
        ])
        isHidden = true
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError("init(coder:) is not supported") }

    // mark is the icon as the app's own page drew it: the light picture and the dark one.
    func show(name text: String, mark: [UIImage]?) {
        name.text = text
        accessibilityLabel = text
        isAccessibilityElement = true
        icon.image = mark.flatMap(Self.dynamic)
        // Its place stays while the picture is not there yet, so that nothing moves when it comes.
        let shows: CGFloat = mark == nil ? 0 : 1
        guard icon.alpha != shows else { return }
        if UIAccessibility.isReduceMotionEnabled || isHidden { icon.alpha = shows } else {
            UIView.animate(withDuration: 0.15) { self.icon.alpha = shows }
        }
    }

    // Stands on its page, at once.
    func reveal() {
        leaving = false
        layer.removeAllAnimations()
        alpha = 1
        isHidden = false
    }

    // Goes, with a short fade when fade is set.
    func dismiss(fade: Bool) {
        guard !isHidden else { return }
        guard fade else { return finish() }
        guard !leaving else { return }
        leaving = true
        UIView.animate(withDuration: 0.2, delay: 0, options: .beginFromCurrentState, animations: { self.alpha = 0 }) { _ in
            if self.leaving { self.finish() }
        }
    }

    private func finish() {
        leaving = false
        layer.removeAllAnimations()
        alpha = 1
        isHidden = true
    }

    private static func dynamic(_ pictures: [UIImage]) -> UIImage? {
        guard let light = pictures.first, let dark = pictures.last else { return nil }
        light.imageAsset?.register(dark, with: UITraitCollection(userInterfaceStyle: .dark))
        return light
    }
}
