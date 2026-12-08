import { Ionicons } from '@expo/vector-icons';
import { SafeAreaView, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import BackButton from '../components/BackButton';
import HomeButton from '../components/HomeButton';
import { colors, fonts, radii } from '../theme';

// The games a resident can pick, plus Trivia (which moved here from the
// activity menu). Each tile has its own colour from colors.gameTiles so
// they're easy to tell apart. Trivia is still a placeholder.
const GAMES = [
  { label: 'Memory Match', screen: 'MemoryMatch', icon: 'grid-outline', color: 'memoryMatch' },
  { label: 'Word Games', screen: 'WordGames', icon: 'text-outline', color: 'wordGames' },
  { label: 'Molehunt', screen: 'Molehunt', icon: 'search-outline', color: 'molehunt' },
  { label: 'Trivia', screen: 'Trivia', icon: 'help-circle-outline', color: 'trivia' },
];

// Resident Mode → Games & Trivia. Same look as ActivityMenuScreen: large,
// uniform tiles, each in its own colour, with the icon beside a resident-scale
// label. Header: back to the activity menu, plus the PIN-gated home icon
// (HomeButton) like every other Resident Mode activity screen.
export default function GamesScreen({ navigation, route }) {
  const residentId = route?.params?.residentId;

  return (
    <SafeAreaView style={styles.flex}>
      <ScrollView contentContainerStyle={styles.content}>
        <View style={styles.headerRow}>
          <BackButton navigation={navigation} style={styles.iconNoMargin} size={60} />
          <HomeButton navigation={navigation} destination="ModeSelection" />
        </View>

        <Text style={styles.heading} accessibilityRole="header">
          Games & Trivia
        </Text>
        <Text style={styles.body}>Pick a game to play.</Text>

        <View style={styles.grid}>
          {GAMES.map((game) => (
            <TouchableOpacity
              key={game.screen}
              style={[styles.tile, { backgroundColor: colors.gameTiles[game.color].bg }]}
              // residentId passed along for future per-resident features.
              onPress={() => navigation.navigate(game.screen, { residentId })}
              activeOpacity={0.8}
              accessibilityRole="button"
              accessibilityLabel={game.label}
            >
              <Ionicons name={game.icon} size={34} color={colors.gameTiles[game.color].icon} />
              <Text style={styles.tileLabel}>{game.label}</Text>
            </TouchableOpacity>
          ))}
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

// Tile and text sizes mirror ActivityMenuScreen's, so the two menus feel
// like one continuous place for the resident.
const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: colors.background },
  content: { padding: 24, paddingTop: 24, paddingBottom: 48 },
  headerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8,
  },
  iconNoMargin: { marginBottom: 0 },
  heading: {
    fontFamily: fonts.serifBold,
    fontSize: 32,
    color: colors.textPrimary,
    marginBottom: 8,
  },
  body: {
    fontFamily: fonts.sansRegular,
    fontSize: 24,
    color: colors.textMuted,
    lineHeight: 32,
    marginBottom: 24,
  },
  // Two tiles per row, flush to both edges — same layout rules as
  // ActivityMenuScreen's grid (see the comments there).
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    rowGap: 16,
  },
  tile: {
    width: '48.5%',
    height: 132,
    borderRadius: radii.lg,
    paddingHorizontal: 16,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 16,
  },
  tileLabel: {
    flex: 1,
    fontFamily: fonts.sansBold,
    fontSize: 28,
    lineHeight: 34,
    color: colors.textPrimary,
  },
});
