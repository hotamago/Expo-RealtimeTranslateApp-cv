import React, { useState } from 'react';
import { 
  View, 
  Text, 
  TouchableOpacity, 
  Modal, 
  FlatList, 
  StyleSheet,
  Dimensions
} from 'react-native';
import { IconSymbol } from '@/components/ui/IconSymbol';
import { ThemedView } from '@/components/ThemedView';
import { ThemedText } from '@/components/ThemedText';
import { Language } from '@/constants/TranslationConfig';
import { useThemeColor } from '@/hooks/useThemeColor';

interface LanguageDropdownProps {
  label: string;
  value: Language;
  options: Language[];
  onSelect: (language: Language) => void;
}

export function LanguageDropdown({ label, value, options, onSelect }: LanguageDropdownProps) {
  const [modalVisible, setModalVisible] = useState(false);
  const tintColor = useThemeColor({}, 'tint');
  const backgroundColor = useThemeColor({}, 'background');
  const textColor = useThemeColor({}, 'text');

  return (
    <View style={styles.container}>
      <ThemedText style={styles.label}>{label}</ThemedText>
      <TouchableOpacity 
        style={[styles.dropdownButton, { borderColor: tintColor }]} 
        onPress={() => setModalVisible(true)}
        activeOpacity={0.7}
      >
        <ThemedText>{value.name}</ThemedText>
        <IconSymbol name="chevron.right" size={18} color={textColor} style={styles.chevron} />
      </TouchableOpacity>

      <Modal
        visible={modalVisible}
        transparent={true}
        animationType="slide"
        onRequestClose={() => setModalVisible(false)}
      >
        <TouchableOpacity 
          style={styles.modalOverlay} 
          activeOpacity={1} 
          onPress={() => setModalVisible(false)}
        >
          <ThemedView style={styles.modalContainer}>
            <ThemedText type="subtitle" style={styles.modalTitle}>Select Language</ThemedText>
            
            <FlatList
              data={options}
              renderItem={({ item }) => (
                <TouchableOpacity
                  style={[
                    styles.optionItem, 
                    item.code === value.code && { backgroundColor: tintColor + '30' }
                  ]}
                  onPress={() => {
                    onSelect(item);
                    setModalVisible(false);
                  }}
                >
                  <ThemedText>{item.name}</ThemedText>
                  {item.code === value.code && (
                    <IconSymbol 
                      name="chevron.right" 
                      size={18} 
                      color={tintColor}
                    />
                  )}
                </TouchableOpacity>
              )}
              keyExtractor={(item) => item.code}
            />
          </ThemedView>
        </TouchableOpacity>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    width: '100%',
    marginBottom: 16,
  },
  label: {
    marginBottom: 8,
    fontWeight: '600',
  },
  dropdownButton: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    borderWidth: 1,
    borderRadius: 8,
    padding: 12,
  },
  chevron: {
    transform: [{ rotate: '90deg' }]
  },
  modalOverlay: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: 'rgba(0, 0, 0, 0.5)',
  },
  modalContainer: {
    width: Dimensions.get('window').width * 0.85,
    maxHeight: Dimensions.get('window').height * 0.7,
    borderRadius: 12,
    padding: 16,
    paddingBottom: 24,
  },
  modalTitle: {
    marginBottom: 16,
    textAlign: 'center',
  },
  optionItem: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: 16,
    borderRadius: 8,
    marginBottom: 4,
  },
});