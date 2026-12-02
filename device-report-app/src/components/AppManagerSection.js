import { useMemo, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Image,
  Modal,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { THEME } from '../theme/theme';
import {
  APP_FILTERS,
  APP_SORTS,
  filterAndSortApps,
  formatAppClassification,
  formatInstallerName,
} from '../utils/appInventory';
import { NOT_AVAILABLE, formatDataSize, formatTimestamp } from '../utils/formatters';
import {
  formatIntelligenceStatusLabel,
  formatIntelligenceValue,
} from '../utils/intelligenceSchema';

function AppAvatar({ app, size = 40 }) {
  if (app?.iconUri) {
    return (
      <Image
        source={{ uri: app.iconUri }}
        accessibilityLabel={`${app.appName || app.packageName} icon`}
        style={{ width: size, height: size, borderRadius: Math.round(size * 0.24) }}
      />
    );
  }

  const letter = String(app?.appName || app?.packageName || '?').slice(0, 1).toUpperCase();
  return (
    <View
      style={[
        styles.avatarFallback,
        { width: size, height: size, borderRadius: Math.round(size * 0.24) },
      ]}
    >
      <Text style={styles.avatarFallbackText}>{letter}</Text>
    </View>
  );
}

function AppDetailsModal({ app, onClose }) {
  const [showAllPermissions, setShowAllPermissions] = useState(false);

  if (!app) {
    return null;
  }

  const perms = Array.isArray(app.permissions) ? app.permissions : [];
  const visiblePerms = showAllPermissions ? perms : perms.slice(0, 20);

  return (
    <Modal
      animationType="slide"
      transparent
      visible={Boolean(app)}
      onRequestClose={onClose}
    >
      <View style={styles.modalBackdrop}>
        <View style={styles.modalCard}>
          <View style={styles.modalHeader}>
            <View style={styles.modalTitleRow}>
              <AppAvatar app={app} size={48} />
              <View style={styles.modalTitleTextCol}>
                <Text style={styles.modalTitle} numberOfLines={2}>
                  {app.appName || app.packageName}
                </Text>
                <Text style={styles.modalPkg} selectable numberOfLines={2}>
                  {app.packageName}
                </Text>
              </View>
            </View>
            <TouchableOpacity
              accessibilityRole="button"
              accessibilityLabel="Close application details"
              onPress={() => {
                setShowAllPermissions(false);
                onClose();
              }}
              style={styles.modalCloseBtn}
            >
              <Text style={styles.modalCloseText}>Close</Text>
            </TouchableOpacity>
          </View>

          <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={styles.modalBody}>
            <View style={styles.detailRow}>
              <Text style={styles.detailLabel}>Version</Text>
              <Text style={styles.detailValue} selectable>
                {app.versionName || NOT_AVAILABLE}
                {typeof app.versionCode === 'number' ? ` (Code ${app.versionCode})` : ''}
              </Text>
            </View>
            <View style={styles.detailRow}>
              <Text style={styles.detailLabel}>Classification</Text>
              <Text style={styles.detailValue}>{formatAppClassification(app)}</Text>
            </View>
            {app.category ? (
              <View style={styles.detailRow}>
                <Text style={styles.detailLabel}>Category</Text>
                <Text style={styles.detailValue}>{app.category}</Text>
              </View>
            ) : null}
            <View style={styles.detailRow}>
              <Text style={styles.detailLabel}>Enabled State</Text>
              <Text style={styles.detailValue}>
                {app.enabledState || (app.enabled ? 'Enabled' : 'Disabled')}
              </Text>
            </View>
            <View style={styles.detailRow}>
              <Text style={styles.detailLabel}>Target SDK / Min SDK</Text>
              <Text style={styles.detailValue}>
                {app.targetSdkVersion ? `API ${app.targetSdkVersion}` : NOT_AVAILABLE}
                {app.minSdkVersion ? ` / Min API ${app.minSdkVersion}` : ''}
              </Text>
            </View>
            <View style={styles.detailRow}>
              <Text style={styles.detailLabel}>Installed Date</Text>
              <Text style={styles.detailValue}>
                {app.firstInstallTime ? formatTimestamp(new Date(app.firstInstallTime).toISOString()) : NOT_AVAILABLE}
              </Text>
            </View>
            <View style={styles.detailRow}>
              <Text style={styles.detailLabel}>Last Updated</Text>
              <Text style={styles.detailValue}>
                {app.lastUpdateTime ? formatTimestamp(new Date(app.lastUpdateTime).toISOString()) : NOT_AVAILABLE}
              </Text>
            </View>
            <View style={styles.detailRow}>
              <Text style={styles.detailLabel}>Installer Source</Text>
              <Text style={styles.detailValue} selectable>
                {formatInstallerName(app.installingPackage)}
              </Text>
            </View>
            <View style={styles.detailRow}>
              <Text style={styles.detailLabel}>Measured Public APK Size</Text>
              <Text style={styles.detailValue}>
                {typeof app.apkSizeBytes === 'number'
                  ? formatDataSize(app.apkSizeBytes)
                  : 'Unavailable (Restricted / Non-measurable path)'}
              </Text>
            </View>
            {app.apkPublicPath ? (
              <View style={styles.detailRow}>
                <Text style={styles.detailLabel}>Public APK Path</Text>
                <Text style={styles.detailValue} selectable>
                  {app.apkPublicPath}
                </Text>
              </View>
            ) : null}

            <View style={styles.privacyNoticeBox}>
              <Text style={styles.privacyNoticeText}>
                App user data/cache size and private internal files are protected by Android sandboxing; Diagno never accesses private app storage or credentials.
              </Text>
            </View>

            <View style={styles.permSectionHeader}>
              <Text style={styles.permSectionTitle}>
                Requested Permissions ({app.requestedPermissionsCount ?? perms.length})
              </Text>
              {typeof app.grantedPermissionsCount === 'number' ? (
                <Text style={styles.permSummaryCount}>
                  {app.grantedPermissionsCount} granted
                </Text>
              ) : null}
            </View>

            {perms.length === 0 ? (
              <Text style={styles.emptyMetaText}>No permissions declared by this package.</Text>
            ) : (
              visiblePerms.map((p, idx) => (
                <View key={`${p.name}-${idx}`} style={styles.permItem}>
                  <Text style={styles.permName} selectable>
                    {p.name}
                  </Text>
                  <View
                    style={[
                      styles.permStatePill,
                      p.granted === true
                        ? styles.pillGranted
                        : p.granted === false
                          ? styles.pillDenied
                          : styles.pillUnknown,
                    ]}
                  >
                    <Text style={styles.permStateText}>
                      {p.granted === true ? 'Granted' : p.granted === false ? 'Not Granted' : 'Inaccessible'}
                    </Text>
                  </View>
                </View>
              ))
            )}

            {perms.length > 20 && !showAllPermissions ? (
              <TouchableOpacity
                accessibilityRole="button"
                onPress={() => setShowAllPermissions(true)}
                style={styles.showMoreBtn}
              >
                <Text style={styles.showMoreText}>
                  Show all {perms.length} permissions
                </Text>
              </TouchableOpacity>
            ) : null}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

/**
 * Modular App Manager screen backed by FlatList for smooth large-inventory rendering.
 */
export function AppManagerSection({
  inventory,
  loading,
  error,
  onRefresh,
  contentContainerStyle,
  ListHeaderExtra = null,
}) {
  const [filter, setFilter] = useState('all');
  const [sortBy, setSortBy] = useState('name');
  const [query, setQuery] = useState('');
  const [selectedApp, setSelectedApp] = useState(null);

  const filteredApps = useMemo(
    () =>
      filterAndSortApps(inventory?.apps || [], {
        filter,
        query,
        sortBy,
      }),
    [inventory?.apps, filter, query, sortBy]
  );

  const metrics = inventory?.metrics || {};
  const isAvailableList = Boolean(inventory?.apps && inventory.apps.length > 0);

  const renderHeader = () => (
    <View style={styles.headerBlock}>
      {ListHeaderExtra}

      <View style={styles.card}>
        <View style={styles.cardTopRow}>
          <View style={styles.titleBlock}>
            <Text style={styles.cardTitle}>App Manager &amp; Package Inventory</Text>
            <Text style={styles.cardSubtitle}>
              Reads visible installed applications locally via Android PackageManager.
            </Text>
          </View>
          <TouchableOpacity
            accessibilityRole="button"
            disabled={loading}
            onPress={onRefresh}
            style={[styles.refreshBtn, loading && styles.btnDisabled]}
          >
            {loading ? (
              <ActivityIndicator color="#ffffff" size="small" />
            ) : (
              <Text style={styles.refreshBtnText}>Refresh</Text>
            )}
          </TouchableOpacity>
        </View>

        <View style={styles.privacyNoticeBox}>
          <Text style={styles.privacyNoticeText}>
            Privacy: Inventory metadata stays strictly on your device and never leaves unless you export a report.
          </Text>
        </View>

        {inventory ? (
          <>
            <View style={styles.coverageBox}>
              <View style={styles.coverageHeader}>
                <Text style={styles.coverageTitle}>Inventory Coverage</Text>
                <View
                  style={[
                    styles.statusBadge,
                    inventory.coverageStatus === 'available'
                      ? styles.badgeOk
                      : inventory.coverageStatus === 'partial_data'
                        ? styles.badgeWarn
                        : styles.badgeMuted,
                  ]}
                >
                  <Text style={styles.statusBadgeText}>
                    {formatIntelligenceStatusLabel(inventory.coverageStatus)}
                  </Text>
                </View>
              </View>
              <Text style={styles.coverageDetail}>{inventory.coverageLabel}</Text>
            </View>

            <View style={styles.metricGrid}>
              {[
                { label: 'Visible', m: metrics.visibleCount },
                { label: 'User', m: metrics.userCount },
                { label: 'System', m: metrics.systemCount },
                { label: 'Enabled', m: metrics.enabledCount },
                { label: 'Disabled', m: metrics.disabledCount },
              ].map((item) => (
                <View key={item.label} style={styles.metricPill}>
                  <Text style={styles.metricPillLabel}>{item.label}</Text>
                  <Text style={styles.metricPillVal}>
                    {formatIntelligenceValue(item.m, (v) => String(v))}
                  </Text>
                </View>
              ))}
            </View>
          </>
        ) : null}

        {error ? (
          <View style={styles.errorBox}>
            <Text style={styles.errorText}>{error}</Text>
          </View>
        ) : null}
      </View>

      {isAvailableList ? (
        <View style={styles.card}>
          <TextInput
            value={query}
            onChangeText={setQuery}
            placeholder="Search app name or package (e.g. com.oneplus)..."
            placeholderTextColor={THEME.textMuted}
            autoCapitalize="none"
            autoCorrect={false}
            style={styles.searchInput}
          />

          <Text style={styles.filterGroupHeading}>CLASSIFICATION FILTER</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipsRow}>
            {APP_FILTERS.map((f) => {
              const active = filter === f.id;
              return (
                <TouchableOpacity
                  key={f.id}
                  onPress={() => setFilter(f.id)}
                  style={[styles.chip, active && styles.chipActive]}
                >
                  <Text style={[styles.chipText, active && styles.chipTextActive]}>{f.label}</Text>
                </TouchableOpacity>
              );
            })}
          </ScrollView>

          <Text style={styles.filterGroupHeading}>SORT BY</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipsRow}>
            {APP_SORTS.map((s) => {
              const active = sortBy === s.id;
              return (
                <TouchableOpacity
                  key={s.id}
                  onPress={() => setSortBy(s.id)}
                  style={[styles.chip, active && styles.chipActive]}
                >
                  <Text style={[styles.chipText, active && styles.chipTextActive]}>{s.label}</Text>
                </TouchableOpacity>
              );
            })}
          </ScrollView>

          <Text style={styles.resultCountText}>
            Showing {filteredApps.length} of {inventory.apps.length} visible apps · Tap any app for details
          </Text>
        </View>
      ) : null}
    </View>
  );

  const renderEmpty = () => {
    if (loading) {
      return (
        <View style={styles.emptyCard}>
          <ActivityIndicator color={THEME.primaryLight} size="large" />
          <Text style={styles.emptyTitle}>Inspecting Visible Applications...</Text>
        </View>
      );
    }
    if (!inventory) {
      return (
        <View style={styles.emptyCard}>
          <Text style={styles.emptyTitle}>No App Inventory Loaded</Text>
          <Text style={styles.emptyMetaText}>Tap Refresh above to inspect visible apps.</Text>
        </View>
      );
    }
    if (!isAvailableList) {
      return (
        <View style={styles.emptyCard}>
          <Text style={styles.emptyTitle}>Application Inventory Unavailable Here</Text>
          <Text style={styles.emptyMetaText}>
            {inventory.detail || inventory.coverageLabel}
          </Text>
        </View>
      );
    }
    return (
      <View style={styles.emptyCard}>
        <Text style={styles.emptyTitle}>No Matching Applications</Text>
        <Text style={styles.emptyMetaText}>Try clearing the search box or switching filters.</Text>
      </View>
    );
  };

  return (
    <>
      <FlatList
        data={filteredApps}
        keyExtractor={(item) => item.packageName}
        renderItem={({ item }) => (
          <TouchableOpacity
            activeOpacity={0.8}
            onPress={() => setSelectedApp(item)}
            style={styles.appRowCard}
          >
            <AppAvatar app={item} size={42} />
            <View style={styles.appRowCenter}>
              <Text style={styles.appRowName} numberOfLines={1}>
                {item.appName || item.packageName}
              </Text>
              <Text style={styles.appRowPkg} numberOfLines={1}>
                {item.packageName}
              </Text>
              <View style={styles.appRowBadges}>
                <View style={styles.miniTag}>
                  <Text style={styles.miniTagText}>
                    {item.isUpdatedSystemApp
                      ? 'System (Updated)'
                      : item.isSystemApp
                        ? 'System'
                        : 'User'}
                  </Text>
                </View>
                {!item.enabled ? (
                  <View style={[styles.miniTag, styles.miniTagWarn]}>
                    <Text style={styles.miniTagWarnText}>Disabled</Text>
                  </View>
                ) : null}
                {item.versionName ? (
                  <Text style={styles.appVersionText} numberOfLines={1}>
                    v{item.versionName}
                  </Text>
                ) : null}
                {typeof item.apkSizeBytes === 'number' ? (
                  <Text style={styles.appVersionText}>{formatDataSize(item.apkSizeBytes)}</Text>
                ) : null}
              </View>
            </View>
            <Text style={styles.chevronText}>Details</Text>
          </TouchableOpacity>
        )}
        ListHeaderComponent={renderHeader}
        ListEmptyComponent={renderEmpty}
        contentContainerStyle={contentContainerStyle}
        initialNumToRender={16}
        maxToRenderPerBatch={16}
        windowSize={9}
        removeClippedSubviews
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      />

      <AppDetailsModal app={selectedApp} onClose={() => setSelectedApp(null)} />
    </>
  );
}

const styles = StyleSheet.create({
  headerBlock: { gap: 14, marginBottom: 10 },
  card: {
    backgroundColor: THEME.surface,
    borderColor: THEME.border,
    borderRadius: 16,
    borderWidth: 1,
    gap: 12,
    padding: 16,
  },
  cardTopRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 12,
    justifyContent: 'space-between',
  },
  titleBlock: { flex: 1, gap: 4 },
  cardTitle: { color: THEME.text, fontSize: 17, fontWeight: '700' },
  cardSubtitle: { color: THEME.textMuted, fontSize: 12, lineHeight: 17 },
  refreshBtn: {
    alignItems: 'center',
    backgroundColor: THEME.primary,
    borderRadius: 10,
    justifyContent: 'center',
    minHeight: 38,
    minWidth: 84,
    paddingHorizontal: 14,
  },
  refreshBtnText: { color: '#ffffff', fontSize: 13, fontWeight: '700' },
  btnDisabled: { opacity: 0.45 },
  privacyNoticeBox: {
    backgroundColor: THEME.infoBg,
    borderColor: THEME.infoBorder,
    borderRadius: 10,
    borderWidth: 1,
    padding: 10,
  },
  privacyNoticeText: { color: THEME.infoText, fontSize: 12, lineHeight: 17 },
  coverageBox: {
    backgroundColor: THEME.surfaceAlt,
    borderColor: THEME.borderSubtle,
    borderRadius: 12,
    borderWidth: 1,
    gap: 6,
    padding: 12,
  },
  coverageHeader: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  coverageTitle: { color: THEME.textSecondary, fontSize: 12, fontWeight: '700' },
  coverageDetail: { color: THEME.textMuted, fontSize: 12, lineHeight: 17 },
  statusBadge: { borderRadius: 999, borderWidth: 1, paddingHorizontal: 9, paddingVertical: 2 },
  badgeOk: { backgroundColor: THEME.successBg, borderColor: THEME.successBorder },
  badgeWarn: { backgroundColor: THEME.warningBg, borderColor: THEME.warningBorder },
  badgeMuted: { backgroundColor: THEME.mutedBg, borderColor: THEME.mutedBorder },
  statusBadgeText: { color: THEME.text, fontSize: 11, fontWeight: '700' },
  metricGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  metricPill: {
    backgroundColor: THEME.surfaceAlt,
    borderColor: THEME.borderSubtle,
    borderRadius: 10,
    borderWidth: 1,
    flexGrow: 1,
    minWidth: 84,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  metricPillLabel: { color: THEME.textMuted, fontSize: 11, fontWeight: '600' },
  metricPillVal: { color: THEME.text, fontSize: 14, fontWeight: '700', marginTop: 2 },
  searchInput: {
    backgroundColor: THEME.surfaceAlt,
    borderColor: THEME.border,
    borderRadius: 10,
    borderWidth: 1,
    color: THEME.text,
    fontSize: 14,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  filterGroupHeading: {
    color: THEME.textMuted,
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.7,
  },
  chipsRow: { flexDirection: 'row', gap: 8 },
  chip: {
    backgroundColor: THEME.surfaceAlt,
    borderColor: THEME.borderSubtle,
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  chipActive: { backgroundColor: THEME.primary, borderColor: THEME.primaryLight },
  chipText: { color: THEME.textSecondary, fontSize: 12, fontWeight: '600' },
  chipTextActive: { color: '#ffffff' },
  resultCountText: { color: THEME.textMuted, fontSize: 12 },
  appRowCard: {
    alignItems: 'center',
    backgroundColor: THEME.surface,
    borderColor: THEME.borderSubtle,
    borderRadius: 14,
    borderWidth: 1,
    flexDirection: 'row',
    gap: 12,
    marginBottom: 10,
    padding: 12,
  },
  avatarFallback: {
    alignItems: 'center',
    backgroundColor: THEME.secondaryBtn,
    borderColor: THEME.border,
    borderWidth: 1,
    justifyContent: 'center',
  },
  avatarFallbackText: { color: THEME.primaryLight, fontSize: 16, fontWeight: '800' },
  appRowCenter: { flex: 1, gap: 3 },
  appRowName: { color: THEME.text, fontSize: 14, fontWeight: '700' },
  appRowPkg: { color: THEME.textMuted, fontSize: 11 },
  appRowBadges: { alignItems: 'center', flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 2 },
  miniTag: {
    backgroundColor: THEME.mutedBg,
    borderRadius: 6,
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  miniTagText: { color: THEME.textSecondary, fontSize: 10, fontWeight: '600' },
  miniTagWarn: { backgroundColor: THEME.warningBg },
  miniTagWarnText: { color: THEME.warningText, fontSize: 10, fontWeight: '700' },
  appVersionText: { color: THEME.textMuted, fontSize: 11 },
  chevronText: { color: THEME.primaryLight, fontSize: 12, fontWeight: '700' },
  emptyCard: {
    alignItems: 'center',
    backgroundColor: THEME.surface,
    borderColor: THEME.border,
    borderRadius: 16,
    borderWidth: 1,
    gap: 8,
    padding: 24,
  },
  emptyTitle: { color: THEME.text, fontSize: 15, fontWeight: '700', textAlign: 'center' },
  emptyMetaText: { color: THEME.textMuted, fontSize: 13, lineHeight: 19, textAlign: 'center' },
  errorBox: {
    backgroundColor: THEME.errorBg,
    borderColor: THEME.errorBorder,
    borderRadius: 10,
    borderWidth: 1,
    padding: 10,
  },
  errorText: { color: THEME.errorText, fontSize: 12 },
  modalBackdrop: {
    backgroundColor: 'rgba(2, 6, 23, 0.78)',
    flex: 1,
    justifyContent: 'flex-end',
  },
  modalCard: {
    backgroundColor: '#0c162a',
    borderColor: THEME.border,
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    borderTopWidth: 1,
    maxHeight: '88%',
    padding: 18,
  },
  modalHeader: {
    alignItems: 'center',
    borderBottomColor: THEME.borderSubtle,
    borderBottomWidth: 1,
    flexDirection: 'row',
    gap: 10,
    justifyContent: 'space-between',
    paddingBottom: 12,
  },
  modalTitleRow: { alignItems: 'center', flex: 1, flexDirection: 'row', gap: 12 },
  modalTitleTextCol: { flex: 1, gap: 2 },
  modalTitle: { color: THEME.text, fontSize: 17, fontWeight: '800' },
  modalPkg: { color: THEME.textMuted, fontSize: 12 },
  modalCloseBtn: {
    backgroundColor: THEME.secondaryBtn,
    borderColor: THEME.border,
    borderRadius: 8,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 7,
  },
  modalCloseText: { color: THEME.text, fontSize: 12, fontWeight: '700' },
  modalBody: { gap: 10, paddingTop: 14, paddingBottom: 24 },
  detailRow: {
    borderBottomColor: THEME.borderSubtle,
    borderBottomWidth: StyleSheet.hairlineWidth,
    gap: 4,
    paddingBottom: 8,
  },
  detailLabel: { color: THEME.textMuted, fontSize: 11, fontWeight: '700' },
  detailValue: { color: THEME.text, fontSize: 13, lineHeight: 18 },
  permSectionHeader: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: 6,
  },
  permSectionTitle: { color: THEME.text, fontSize: 14, fontWeight: '700' },
  permSummaryCount: { color: THEME.successText, fontSize: 12, fontWeight: '700' },
  permItem: {
    alignItems: 'center',
    backgroundColor: THEME.surfaceAlt,
    borderColor: THEME.borderSubtle,
    borderRadius: 10,
    borderWidth: 1,
    flexDirection: 'row',
    gap: 8,
    justifyContent: 'space-between',
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  permName: { color: THEME.textSecondary, flex: 1, fontSize: 11 },
  permStatePill: { borderRadius: 999, paddingHorizontal: 8, paddingVertical: 2 },
  pillGranted: { backgroundColor: THEME.successBg },
  pillDenied: { backgroundColor: THEME.warningBg },
  pillUnknown: { backgroundColor: THEME.mutedBg },
  permStateText: { color: THEME.text, fontSize: 10, fontWeight: '700' },
  showMoreBtn: {
    alignItems: 'center',
    backgroundColor: THEME.secondaryBtn,
    borderRadius: 10,
    paddingVertical: 10,
  },
  showMoreText: { color: THEME.primaryLight, fontSize: 13, fontWeight: '700' },
});
